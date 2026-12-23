import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Camera, FolderOpen, Hand, Save } from 'lucide-react';
import {
  ArmPose,
  BodyPose,
  CameraPreset,
  ClothToolMode,
  GarmentId,
  GarmentOptions,
  HandState,
  Language,
  LegPose,
  LightingSettings,
  SavedFoldsPayload,
  ShadingSettings,
  SubjectMode,
  ViewSettings,
  WindSettings,
} from '../types/simulator';
import { GizmoWidgetType, JointGizmoId, MannequinRig } from '../engine/mannequinRig';
import { ClothSolver } from '../engine/clothSolver';
import { buildGarment } from '../engine/garmentBuilders';
import { HandJointSlot, HandsSceneRig, SelectedHandJoint } from '../engine/handBuilder';
import { StudioRenderPipeline } from '../engine/renderPipeline';
import { getGarmentById } from '../data/garments';
import { t } from '../i18n/translations';

export interface ViewportHandle {
  redrape: () => void;
  exportFolds: () => SavedFoldsPayload | null;
  importFolds: (payload: SavedFoldsPayload) => boolean;
}

interface Viewport3DProps {
  lang: Language;
  subject: SubjectMode;
  garmentId: GarmentId;
  garmentOptions: GarmentOptions;
  clothBuildVersion: number;
  pose: BodyPose;
  selectedJoint: JointGizmoId;
  onSelectJoint: (id: JointGizmoId) => void;
  onChangePose: (next: BodyPose) => void;
  wind: WindSettings;
  shading: ShadingSettings;
  lighting: LightingSettings;
  view: ViewSettings;
  onToggleJoints: () => void;
  handState: HandState;
  onChangeHandState: (next: HandState) => void;
  selectedHandJoint: SelectedHandJoint;
  onSelectHandJoint: (sel: SelectedHandJoint) => void;
  onLoadSavedPayload: (payload: SavedFoldsPayload) => void;
}

function resolvePalette(garmentId: GarmentId, opts: GarmentOptions) {
  const meta = getGarmentById(garmentId);
  if (opts.colorMode === 'studio') return meta.studioPalette;
  if (opts.colorMode === 'authentic') return meta.authenticPalette;
  const base = new THREE.Color(opts.customColor);
  const darker = base.clone().multiplyScalar(0.82);
  const lighter = base.clone().lerp(new THREE.Color('#ffffff'), 0.28);
  const trim = base.clone().multiplyScalar(0.65);
  return {
    primary: `#${base.getHexString()}`,
    secondary: `#${lighter.getHexString()}`,
    accent: `#${darker.getHexString()}`,
    trim: `#${trim.getHexString()}`,
  };
}

function lerpArm(cur: ArmPose, target: ArmPose, alpha: number): number {
  let d = 0;
  const step = (a: number, b: number) => {
    const diff = (b - a) * alpha;
    if (Math.abs(diff) > d) d = Math.abs(diff);
    return a + diff;
  };
  cur.shoulderPos.elevation = step(cur.shoulderPos.elevation, target.shoulderPos.elevation);
  cur.shoulderPos.protraction = step(cur.shoulderPos.protraction, target.shoulderPos.protraction);
  cur.shoulderPos.width = step(cur.shoulderPos.width, target.shoulderPos.width);
  cur.shoulderRaiseFront = step(cur.shoulderRaiseFront, target.shoulderRaiseFront);
  cur.shoulderRaiseSide = step(cur.shoulderRaiseSide, target.shoulderRaiseSide);
  cur.shoulderInwardTurn = step(cur.shoulderInwardTurn, target.shoulderInwardTurn);
  cur.elbowBend = step(cur.elbowBend, target.elbowBend);
  cur.elbowPronation = step(cur.elbowPronation, target.elbowPronation);
  return d;
}

function lerpLeg(cur: LegPose, target: LegPose, alpha: number): number {
  let d = 0;
  const step = (a: number, b: number) => {
    const diff = (b - a) * alpha;
    if (Math.abs(diff) > d) d = Math.abs(diff);
    return a + diff;
  };
  cur.hipRaiseFront = step(cur.hipRaiseFront, target.hipRaiseFront);
  cur.hipRaiseSide = step(cur.hipRaiseSide, target.hipRaiseSide);
  cur.hipInwardTurn = step(cur.hipInwardTurn, target.hipInwardTurn);
  cur.kneeBend = step(cur.kneeBend, target.kneeBend);
  cur.ankleTilt = step(cur.ankleTilt, target.ankleTilt);
  return d;
}

function lerpBodyPose(cur: BodyPose, target: BodyPose, alpha: number): number {
  let d = 0;
  const step = (a: number, b: number) => {
    const diff = (b - a) * alpha;
    if (Math.abs(diff) > d) d = Math.abs(diff);
    return a + diff;
  };
  cur.torso.bend = step(cur.torso.bend, target.torso.bend);
  cur.torso.sideBend = step(cur.torso.sideBend, target.torso.sideBend);
  cur.torso.twist = step(cur.torso.twist, target.torso.twist);
  cur.pelvis.bend = step(cur.pelvis.bend, target.pelvis.bend);
  cur.pelvis.sideBend = step(cur.pelvis.sideBend, target.pelvis.sideBend);
  cur.pelvis.heightOffset = step(cur.pelvis.heightOffset, target.pelvis.heightOffset);
  d = Math.max(d, lerpArm(cur.leftArm, target.leftArm, alpha));
  d = Math.max(d, lerpArm(cur.rightArm, target.rightArm, alpha));
  d = Math.max(d, lerpLeg(cur.leftLeg, target.leftLeg, alpha));
  d = Math.max(d, lerpLeg(cur.rightLeg, target.rightLeg, alpha));
  return d;
}

const JOINT_LABELS: Record<JointGizmoId, { en: string; vi: string }> = {
  leftShoulderPos: { en: 'Left Shoulder Position', vi: 'Vị trí Vai Trái' },
  rightShoulderPos: { en: 'Right Shoulder Position', vi: 'Vị trí Vai Phải' },
  chest: { en: 'Chest / Torso', vi: 'Ngực / Thân trên' },
  leftElbow: { en: 'Left Upper Arm / Elbow', vi: 'Cánh tay / Khuỷu Trái' },
  rightElbow: { en: 'Right Upper Arm / Elbow', vi: 'Cánh tay / Khuỷu Phải' },
  leftWrist: { en: 'Left Forearm / Wrist', vi: 'Cẳng tay / Cổ tay Trái' },
  rightWrist: { en: 'Right Forearm / Wrist', vi: 'Cẳng tay / Cổ tay Phải' },
  leftKnee: { en: 'Left Hip / Knee', vi: 'Đùi / Gối Trái' },
  rightKnee: { en: 'Right Hip / Knee', vi: 'Đùi / Gối Phải' },
};

export const Viewport3D = React.forwardRef<ViewportHandle, Viewport3DProps>(
  (
    {
      lang,
      subject,
      garmentId,
      garmentOptions,
      clothBuildVersion,
      pose,
      selectedJoint,
      onSelectJoint,
      onChangePose,
      wind,
      shading,
      lighting,
      view,
      onToggleJoints,
      handState,
      onChangeHandState,
      selectedHandJoint,
      onSelectHandJoint,
      onLoadSavedPayload,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const [clothTool, setClothTool] = useState<ClothToolMode>('orbit');
    const [toastMsg, setToastMsg] = useState<string | null>(null);
    const [dragHudText, setDragHudText] = useState<string | null>(null);
    const [cursorStyle, setCursorStyle] = useState<'grab' | 'pointer' | 'grabbing'>('grab');

    // Smoothed live pose for graceful cloth transition when switching pose presets
    const animatedPoseRef = useRef<BodyPose>(JSON.parse(JSON.stringify(pose)));

    const stateRef = useRef({
      subject,
      garmentId,
      garmentOptions,
      pose,
      selectedJoint,
      wind,
      shading,
      lighting,
      view,
      handState,
      clothTool,
      lang,
    });
    stateRef.current = {
      subject,
      garmentId,
      garmentOptions,
      pose,
      selectedJoint,
      wind,
      shading,
      lighting,
      view,
      handState,
      clothTool,
      lang,
    };

    const poseCallbackRef = useRef(onChangePose);
    poseCallbackRef.current = onChangePose;
    const selectJointRef = useRef(onSelectJoint);
    selectJointRef.current = onSelectJoint;
    const handCallbackRef = useRef(onChangeHandState);
    handCallbackRef.current = onChangeHandState;
    const selectHandJointRef = useRef(onSelectHandJoint);
    selectHandJointRef.current = onSelectHandJoint;

    const engineRef = useRef<{
      pipeline: StudioRenderPipeline;
      camera: THREE.PerspectiveCamera;
      controls: OrbitControls;
      mannequin: MannequinRig;
      cloth: ClothSolver;
      hands: HandsSceneRig;
    } | null>(null);

    const showToast = (msg: string) => {
      setToastMsg(msg);
      window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2200);
    };

    const rebuildActiveGarment = () => {
      const eng = engineRef.current;
      if (!eng) return;
      const st = stateRef.current;
      animatedPoseRef.current = JSON.parse(JSON.stringify(st.pose));
      eng.mannequin.updatePose(animatedPoseRef.current, st.garmentOptions.cut);
      eng.mannequin.snapSurfaceColliderHistory();
      const built = buildGarment(st.garmentId, eng.mannequin.landmarks, st.garmentOptions);
      const palette = resolvePalette(st.garmentId, st.garmentOptions);
      eng.cloth.loadGarment(
        built,
        eng.mannequin.landmarks,
        palette,
        st.garmentOptions.creases,
        st.garmentOptions.colorMode === 'studio',
      );
      eng.cloth.warmupDrape(
        eng.mannequin.landmarks,
        eng.mannequin.getColliders(),
        st.garmentOptions.stiffness,
        st.garmentOptions.creases,
        st.wind,
        eng.mannequin.getSurfaceCollider(),
        42,
      );
    };

    useImperativeHandle(ref, () => ({
      redrape: () => {
        rebuildActiveGarment();
        showToast(lang === 'vi' ? 'Đã thả vải lại' : 'Garment redraped');
      },
      exportFolds: () => {
        const eng = engineRef.current;
        if (!eng) return null;
        const st = stateRef.current;
        return {
          version: 1,
          garmentId: st.garmentId,
          pose: st.pose,
          options: st.garmentOptions,
          wind: st.wind,
          positions: eng.cloth.exportPositions(),
        };
      },
      importFolds: (payload: SavedFoldsPayload) => {
        const eng = engineRef.current;
        if (!eng) return false;
        return eng.cloth.importPositions(payload.positions);
      },
    }));

    // Initialize Three.js engine & HandRef-grade interactive 3D Gizmos
    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      const pipeline = new StudioRenderPipeline(canvas);
      const camera = new THREE.PerspectiveCamera(36, 1, 0.08, 40);
      camera.position.set(0.35, 1.16, 3.35);

      const controls = new OrbitControls(camera, canvas);
      controls.target.set(0, 0.86, 0);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 0.65;
      controls.maxDistance = 7.5;
      controls.maxPolarAngle = Math.PI * 0.96;
      controls.update();

      const mannequin = new MannequinRig();
      const cloth = new ClothSolver();
      const hands = new HandsSceneRig();
      hands.group.visible = false;

      pipeline.scene.add(mannequin.root, cloth.group, hands.group, hands.gizmoGroup);
      engineRef.current = { pipeline, camera, controls, mannequin, cloth, hands };

      const handleResize = () => {
        const rect = container.getBoundingClientRect();
        camera.aspect = Math.max(0.1, rect.width / Math.max(1, rect.height));
        camera.updateProjectionMatrix();
        pipeline.resize(rect.width, rect.height);
      };
      handleResize();
      const resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(container);

      rebuildActiveGarment();

      // Raycasting for 3D Joint Dots, Red/Green Arcs, Shoulder Axis Arrows, and Pull Fabric
      const raycaster = new THREE.Raycaster();
      const pointerNDC = new THREE.Vector2();
      const dragPlane = new THREE.Plane();
      const intersectPt = new THREE.Vector3();

      let activeMode: 'none' | 'pull' | 'joint' | 'handJoint' = 'none';
      let draggedJointId: JointGizmoId | null = null;
      let draggedWidget: GizmoWidgetType = 'dot';
      let draggedHandJoint: SelectedHandJoint | null = null;
      let draggedHandWidget: 'dot' | 'arcFlex' | 'arcSpread' = 'dot';
      let dragStartPos = new THREE.Vector3();
      let dragStartClientX = 0;
      let dragStartClientY = 0;
      let dragStartPose: BodyPose | null = null;
      let dragStartHandState: HandState | null = null;

      const setPointerFromEvent = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      };

      const getActivePickMeshes = (): THREE.Mesh[] => {
        const out: THREE.Mesh[] = [];
        for (const p of mannequin.pickables) {
          // Only pick visible manipulator widgets
          if (p.widgetType === 'dot') {
            out.push(p.hitMesh);
          } else {
            let vis = true;
            let obj: THREE.Object3D | null = p.hitMesh;
            while (obj) {
              if (!obj.visible) {
                vis = false;
                break;
              }
              obj = obj.parent;
            }
            if (vis) out.push(p.hitMesh);
          }
        }
        return out;
      };

      const getActiveHandPickMeshes = (): THREE.Mesh[] => {
        const out: THREE.Mesh[] = [];
        for (const p of hands.pickables) {
          let vis = true;
          let obj: THREE.Object3D | null = p.hitMesh;
          while (obj) {
            if (!obj.visible) {
              vis = false;
              break;
            }
            obj = obj.parent;
          }
          if (vis) out.push(p.hitMesh);
        }
        return out;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const st = stateRef.current;
        setPointerFromEvent(e);
        raycaster.setFromCamera(pointerNDC, camera);

        // 0. Interactive 3D Finger Joint Gizmos in Hands Mode!
        if (st.subject === 'hands') {
          if (!st.view.showJoints) return;
          const hits = raycaster.intersectObjects(getActiveHandPickMeshes(), false);
          if (hits.length > 0) {
            const hit = hits.find((h) => h.object.userData.widgetType !== 'dot') ?? hits[0];
            const ud = hit.object.userData as {
              side: 'left' | 'right';
              finger: SelectedHandJoint['finger'];
              joint: HandJointSlot;
              widgetType: 'dot' | 'arcFlex' | 'arcSpread';
            };
            const sel: SelectedHandJoint = { side: ud.side, finger: ud.finger, joint: ud.joint };
            hands.setSelectedJoint(sel);
            selectHandJointRef.current(sel);
            if (st.handState.activeSide !== ud.side) {
              handCallbackRef.current({ ...st.handState, activeSide: ud.side });
            }

            draggedHandJoint = sel;
            draggedHandWidget = ud.widgetType;
            activeMode = 'handJoint';
            controls.enabled = false;
            setCursorStyle('grabbing');
            dragStartClientX = e.clientX;
            dragStartClientY = e.clientY;
            dragStartHandState = JSON.parse(JSON.stringify(st.handState)) as HandState;
            canvas.setPointerCapture(e.pointerId);
            setDragHudText(`${ud.side.toUpperCase()} ${ud.finger} (${ud.joint})`);
          }
          return;
        }

        // 1. Check 3D Joint Gizmos first when Joints overlay is visible!
        if (st.view.showJoints) {
          const hits = raycaster.intersectObjects(getActivePickMeshes(), false);
          if (hits.length > 0) {
            // Prioritize active axis arrows / arcs if clicking directly on them, otherwise joint dot
            const hit =
              hits.find((h) => h.object.userData.widgetType !== 'dot') ?? hits[0];
            const jId = hit.object.userData.jointId as JointGizmoId;
            const wType = hit.object.userData.widgetType as GizmoWidgetType;

            mannequin.setSelectedJoint(jId);
            selectJointRef.current(jId);

            draggedJointId = jId;
            draggedWidget = wType;
            activeMode = 'joint';
            controls.enabled = false;
            setCursorStyle('grabbing');

            dragStartClientX = e.clientX;
            dragStartClientY = e.clientY;
            dragStartPos.copy(hit.point);
            dragStartPose = JSON.parse(JSON.stringify(st.pose)) as BodyPose;

            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
            canvas.setPointerCapture(e.pointerId);
            setDragHudText(JOINT_LABELS[jId][st.lang]);
            return;
          }
        }

        // 2. Check Pull Fabric mode
        if (st.clothTool === 'pull') {
          const hits = raycaster.intersectObjects(cloth.getClothMeshes(), false);
          if (hits.length > 0) {
            const hit = hits[0];
            const pIdx = hit.object.userData.panelIndex as number;
            cloth.startGrab(pIdx, hit.point);
            activeMode = 'pull';
            controls.enabled = false;
            setCursorStyle('grabbing');
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
            canvas.setPointerCapture(e.pointerId);
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const st = stateRef.current;
        setPointerFromEvent(e);
        raycaster.setFromCamera(pointerNDC, camera);

        // Hover cursor & joint ring highlight when idle in Joints mode (Body AND Hands!)
        if (activeMode === 'none') {
          if (st.view.showJoints && st.subject === 'hands') {
            const hits = raycaster.intersectObjects(getActiveHandPickMeshes(), false);
            if (hits.length > 0) {
              const ud = hits[0].object.userData as SelectedHandJoint;
              hands.setHoveredKey(`${ud.side}:${ud.finger}:${ud.joint}`);
              setCursorStyle('pointer');
            } else {
              hands.setHoveredKey(null);
              setCursorStyle('grab');
            }
            return;
          }
          if (st.view.showJoints && st.subject !== 'hands') {
            const hits = raycaster.intersectObjects(getActivePickMeshes(), false);
            if (hits.length > 0) {
              const jId = hits[0].object.userData.jointId as JointGizmoId;
              mannequin.setHoveredJoint(jId);
              setCursorStyle('pointer');
            } else {
              mannequin.setHoveredJoint(null);
              setCursorStyle('grab');
            }
          } else {
            mannequin.setHoveredJoint(null);
            hands.setHoveredKey(null);
            setCursorStyle('grab');
          }
          return;
        }

        if (activeMode === 'handJoint' && draggedHandJoint && dragStartHandState) {
          const dxPx = e.clientX - dragStartClientX;
          const dyPx = -(e.clientY - dragStartClientY);
          const next = JSON.parse(JSON.stringify(dragStartHandState)) as HandState;
          const isLeft = draggedHandJoint.side === 'left';
          const jointsObj = isLeft ? next.leftJoints : next.rightJoints;
          const fj = jointsObj[draggedHandJoint.finger];

          if (draggedHandWidget === 'arcSpread') {
            fj.baseSpread = THREE.MathUtils.clamp(Math.round(fj.baseSpread + dxPx * 0.45), -30, 36);
            setDragHudText(`${isLeft ? 'L' : 'R'} ${draggedHandJoint.finger} Spread: ${fj.baseSpread}°`);
          } else {
            const deltaDeg = -dyPx * 0.65; // Drag down/inward curls finger, drag up extends!
            if (draggedHandJoint.joint === 'base') {
              fj.baseFlex = THREE.MathUtils.clamp(Math.round(fj.baseFlex + deltaDeg), -25, 100);
              if (draggedHandWidget === 'dot') {
                fj.baseSpread = THREE.MathUtils.clamp(Math.round(fj.baseSpread + dxPx * 0.35), -30, 36);
              }
              setDragHudText(
                `${isLeft ? 'L' : 'R'} ${draggedHandJoint.finger} Base: ${fj.baseFlex}° · Spread ${fj.baseSpread}°`,
              );
            } else if (draggedHandJoint.joint === 'mid') {
              fj.midFlex = THREE.MathUtils.clamp(Math.round(fj.midFlex + deltaDeg), -10, 105);
              setDragHudText(`${isLeft ? 'L' : 'R'} ${draggedHandJoint.finger} Mid Flex: ${fj.midFlex}°`);
            } else {
              fj.tipFlex = THREE.MathUtils.clamp(Math.round(fj.tipFlex + deltaDeg), -10, 90);
              setDragHudText(`${isLeft ? 'L' : 'R'} ${draggedHandJoint.finger} Tip Flex: ${fj.tipFlex}°`);
            }
          }
          if (isLeft) next.leftPreset = '';
          else next.rightPreset = '';
          handCallbackRef.current(next);
          return;
        }

        if (activeMode === 'pull') {
          if (raycaster.ray.intersectPlane(dragPlane, intersectPt)) {
            cloth.moveGrab(intersectPt);
          }
          return;
        }

        if (activeMode === 'joint' && draggedJointId && dragStartPose) {
          const hasPlane = raycaster.ray.intersectPlane(dragPlane, intersectPt);
          const delta = hasPlane ? intersectPt.clone().sub(dragStartPos) : new THREE.Vector3();
          const dxPx = e.clientX - dragStartClientX;
          const dyPx = -(e.clientY - dragStartClientY);
          const next = JSON.parse(JSON.stringify(dragStartPose)) as BodyPose;
          let hud = JOINT_LABELS[draggedJointId][st.lang];

          // ---- Shoulder Position (Diamond or Dedicated 3-Axis Arrows!) ----
          if (draggedJointId === 'leftShoulderPos' || draggedJointId === 'rightShoulderPos') {
            const isLeft = draggedJointId === 'leftShoulderPos';
            const arm = isLeft ? next.leftArm : next.rightArm;
            const sideSign = isLeft ? 1 : -1;

            if (draggedWidget === 'axisY') {
              arm.shoulderPos.elevation = THREE.MathUtils.clamp(
                Math.round((arm.shoulderPos.elevation + delta.y * 100) * 2) / 2,
                -5,
                8,
              );
              hud = `${isLeft ? 'L' : 'R'} Elevation: ${arm.shoulderPos.elevation >= 0 ? '+' : ''}${arm.shoulderPos.elevation} cm`;
            } else if (draggedWidget === 'axisX') {
              arm.shoulderPos.width = THREE.MathUtils.clamp(
                Math.round((arm.shoulderPos.width + sideSign * delta.x * 100) * 2) / 2,
                -4,
                5,
              );
              hud = `${isLeft ? 'L' : 'R'} Width: ${arm.shoulderPos.width >= 0 ? '+' : ''}${arm.shoulderPos.width} cm`;
            } else if (draggedWidget === 'axisZ') {
              arm.shoulderPos.protraction = THREE.MathUtils.clamp(
                Math.round((arm.shoulderPos.protraction + delta.z * 100) * 2) / 2,
                -6,
                6,
              );
              hud = `${isLeft ? 'L' : 'R'} Protraction: ${arm.shoulderPos.protraction >= 0 ? '+' : ''}${arm.shoulderPos.protraction} cm`;
            } else {
              // Free drag on diamond shifts elevation + width + protraction in view plane
              arm.shoulderPos.elevation = THREE.MathUtils.clamp(
                Math.round((arm.shoulderPos.elevation + delta.y * 100) * 2) / 2,
                -5,
                8,
              );
              arm.shoulderPos.width = THREE.MathUtils.clamp(
                Math.round((arm.shoulderPos.width + sideSign * delta.x * 100) * 2) / 2,
                -4,
                5,
              );
              arm.shoulderPos.protraction = THREE.MathUtils.clamp(
                Math.round((arm.shoulderPos.protraction + delta.z * 100) * 2) / 2,
                -6,
                6,
              );
              hud = `${isLeft ? 'L' : 'R'} Shoulder · Elev ${arm.shoulderPos.elevation}cm · W ${arm.shoulderPos.width}cm · Fwd ${arm.shoulderPos.protraction}cm`;
            }
          }
          // ---- Upper Arm / Elbow ----
          else if (draggedJointId === 'leftElbow' || draggedJointId === 'rightElbow') {
            const isLeft = draggedJointId === 'leftElbow';
            const arm = isLeft ? next.leftArm : next.rightArm;
            const sideSign = isLeft ? 1 : -1;
            if (draggedWidget === 'arcBend') {
              arm.shoulderRaiseFront = THREE.MathUtils.clamp(
                Math.round(arm.shoulderRaiseFront + dyPx * 0.65),
                -50,
                175,
              );
              hud = `${isLeft ? 'L' : 'R'} Raise Front: ${arm.shoulderRaiseFront}°`;
            } else if (draggedWidget === 'arcTwist') {
              arm.shoulderRaiseSide = THREE.MathUtils.clamp(
                Math.round(arm.shoulderRaiseSide + sideSign * dxPx * 0.65),
                -15,
                170,
              );
              hud = `${isLeft ? 'L' : 'R'} Raise Side: ${arm.shoulderRaiseSide}°`;
            } else {
              // Direct elbow drag aims upper arm cleanly
              arm.shoulderRaiseFront = THREE.MathUtils.clamp(
                Math.round(arm.shoulderRaiseFront + delta.z * 260 + delta.y * 160),
                -50,
                175,
              );
              arm.shoulderRaiseSide = THREE.MathUtils.clamp(
                Math.round(arm.shoulderRaiseSide + sideSign * delta.x * 260 + delta.y * 110),
                -15,
                170,
              );
              hud = `${isLeft ? 'L' : 'R'} Arm · Front ${arm.shoulderRaiseFront}° · Side ${arm.shoulderRaiseSide}°`;
            }
          }
          // ---- Forearm / Wrist ----
          else if (draggedJointId === 'leftWrist' || draggedJointId === 'rightWrist') {
            const isLeft = draggedJointId === 'leftWrist';
            const arm = isLeft ? next.leftArm : next.rightArm;
            const sideSign = isLeft ? 1 : -1;
            if (draggedWidget === 'arcBend') {
              arm.elbowBend = THREE.MathUtils.clamp(
                Math.round(arm.elbowBend + dyPx * 0.7),
                0,
                145,
              );
              hud = `${isLeft ? 'L' : 'R'} Elbow Bend: ${arm.elbowBend}°`;
            } else if (draggedWidget === 'arcTwist') {
              arm.elbowPronation = THREE.MathUtils.clamp(
                Math.round(arm.elbowPronation + dxPx * 0.7),
                -80,
                90,
              );
              hud = `${isLeft ? 'L' : 'R'} Pronation: ${arm.elbowPronation}°`;
            } else {
              // Direct wrist drag bends elbow + subtly steers shoulder toward cursor!
              arm.elbowBend = THREE.MathUtils.clamp(
                Math.round(arm.elbowBend + delta.y * 280 + delta.z * 160),
                0,
                145,
              );
              arm.shoulderInwardTurn = THREE.MathUtils.clamp(
                Math.round(arm.shoulderInwardTurn - sideSign * delta.x * 220),
                -80,
                80,
              );
              hud = `${isLeft ? 'L' : 'R'} Forearm · Bend ${arm.elbowBend}° · Turn ${arm.shoulderInwardTurn}°`;
            }
          }
          // ---- Chest / Torso ----
          else if (draggedJointId === 'chest') {
            if (draggedWidget === 'arcBend') {
              next.torso.bend = THREE.MathUtils.clamp(Math.round(next.torso.bend - dyPx * 0.45), -35, 60);
              hud = `Chest Bend: ${next.torso.bend}°`;
            } else if (draggedWidget === 'arcTwist') {
              next.torso.twist = THREE.MathUtils.clamp(Math.round(next.torso.twist + dxPx * 0.5), -55, 55);
              hud = `Chest Twist: ${next.torso.twist}°`;
            } else {
              next.torso.sideBend = THREE.MathUtils.clamp(Math.round(next.torso.sideBend + delta.x * 160), -35, 35);
              next.torso.bend = THREE.MathUtils.clamp(Math.round(next.torso.bend + delta.z * 180 - delta.y * 80), -35, 60);
              hud = `Torso · Bend ${next.torso.bend}° · Side ${next.torso.sideBend}°`;
            }
          }
          // ---- Legs / Knees ----
          else if (draggedJointId === 'leftKnee' || draggedJointId === 'rightKnee') {
            const isLeft = draggedJointId === 'leftKnee';
            const leg = isLeft ? next.leftLeg : next.rightLeg;
            const sideSign = isLeft ? 1 : -1;
            if (draggedWidget === 'arcBend') {
              leg.kneeBend = THREE.MathUtils.clamp(Math.round(leg.kneeBend + dyPx * 0.65), 0, 135);
              hud = `${isLeft ? 'L' : 'R'} Knee Bend: ${leg.kneeBend}°`;
            } else if (draggedWidget === 'arcTwist') {
              leg.hipRaiseSide = THREE.MathUtils.clamp(Math.round(leg.hipRaiseSide + sideSign * dxPx * 0.5), -10, 55);
              hud = `${isLeft ? 'L' : 'R'} Hip Side: ${leg.hipRaiseSide}°`;
            } else {
              leg.hipRaiseFront = THREE.MathUtils.clamp(Math.round(leg.hipRaiseFront + delta.y * 220 + delta.z * 160), -35, 110);
              leg.hipRaiseSide = THREE.MathUtils.clamp(Math.round(leg.hipRaiseSide + sideSign * delta.x * 180), -10, 55);
              hud = `${isLeft ? 'L' : 'R'} Leg · Front ${leg.hipRaiseFront}° · Side ${leg.hipRaiseSide}°`;
            }
          }

          setDragHudText(hud);
          // Immediate responsive update while dragging directly
          animatedPoseRef.current = JSON.parse(JSON.stringify(next));
          poseCallbackRef.current(next);
        }
      };

      const onPointerUp = () => {
        if (activeMode === 'pull') {
          cloth.endGrab();
        }
        activeMode = 'none';
        draggedJointId = null;
        draggedHandJoint = null;
        dragStartPose = null;
        dragStartHandState = null;
        controls.enabled = true;
        setCursorStyle('grab');
        setDragHudText(null);
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      // 60fps simulation & render loop
      let rafId = 0;
      let lastTime = performance.now();

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const st = stateRef.current;

        const targetFov = THREE.MathUtils.lerp(18, 76, (st.view.perspective - 8) / 92);
        if (Math.abs(camera.fov - targetFov) > 0.1) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }

        pipeline.applyLighting(st.lighting, st.view.background, st.subject);

        if (st.subject === 'hands') {
          mannequin.root.visible = false;
          cloth.group.visible = false;
          hands.group.visible = true;
          hands.gizmoGroup.visible = st.view.showJoints;
          hands.orientGizmosToCamera(camera);
          hands.update(st.handState);
        } else {
          mannequin.root.visible = true;
          cloth.group.visible = true;
          hands.group.visible = false;
          hands.gizmoGroup.visible = false;
          mannequin.gizmoGroup.visible = st.view.showJoints;
          mannequin.orientGizmoRingsToCamera(camera);

          // Smooth pose easing so switching Typical Poses drapes cloth gracefully without snagging!
          const smoothAlpha = activeMode === 'joint' ? 0.65 : Math.min(1, dt * 10);
          const poseDelta = lerpBodyPose(animatedPoseRef.current, st.pose, smoothAlpha);

          mannequin.updatePose(animatedPoseRef.current, st.garmentOptions.cut);
          cloth.step(
            dt,
            mannequin.landmarks,
            mannequin.getColliders(),
            st.garmentOptions.stiffness,
            st.garmentOptions.creases,
            st.wind,
            6,
            mannequin.getSurfaceCollider(),
          );
          if (poseDelta > 1e-3 || activeMode === 'joint') {
            cloth.updateRigidMeshes(mannequin.landmarks);
          }
        }

        controls.update();
        pipeline.render(
          camera,
          st.shading,
          st.subject === 'hands' ? hands.gizmoGroup : mannequin.gizmoGroup,
        );
      };

      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        controls.dispose();
        cloth.dispose();
        pipeline.dispose();
        engineRef.current = null;
      };
    }, []);

    // Sync selected joint highlight when changed from sidebar (Body & Hands!)
    useEffect(() => {
      engineRef.current?.mannequin.setSelectedJoint(selectedJoint);
    }, [selectedJoint]);

    useEffect(() => {
      engineRef.current?.hands.setSelectedJoint(selectedHandJoint);
    }, [selectedHandJoint]);

    // Rebuild garment mesh when garmentId or structural options change
    useEffect(() => {
      if (subject !== 'hands') {
        rebuildActiveGarment();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [garmentId, clothBuildVersion, subject]);

    // Update fabric palette & crease AO live
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const palette = resolvePalette(garmentId, garmentOptions);
      eng.cloth.updatePalette(
        palette,
        garmentOptions.creases,
        garmentOptions.colorMode === 'studio',
      );
    }, [garmentId, garmentOptions.colorMode, garmentOptions.customColor, garmentOptions.creases]);

    // Recenter camera smoothly per subject (Hands / Tops / Bottoms / Traditional)
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      if (subject === 'hands') {
        const dist = handState.count === 'both' ? 2.45 : 2.15;
        eng.camera.position.set(0, 1.18, dist);
        eng.controls.target.set(0, 1.16, 0);
      } else if (subject === 'bottoms') {
        eng.camera.position.set(0.32, 0.72, 2.35);
        eng.controls.target.set(0, 0.56, 0);
      } else if (subject === 'tops') {
        eng.camera.position.set(0.32, 1.28, 2.65);
        eng.controls.target.set(0, 1.12, 0);
      } else {
        eng.camera.position.set(0.35, 1.16, 3.45);
        eng.controls.target.set(0, 0.88, 0);
      }
      eng.controls.update();
    }, [subject, handState.count]);

    const applyCameraPreset = (preset: CameraPreset) => {
      const eng = engineRef.current;
      if (!eng) return;
      const isHands = subject === 'hands';
      const dist = isHands
        ? handState.count === 'both'
          ? 2.45
          : 2.15
        : subject === 'bottoms'
          ? 2.35
          : subject === 'tops'
            ? 2.65
            : 3.45;
      const ty = isHands ? 1.16 : subject === 'bottoms' ? 0.56 : subject === 'tops' ? 1.12 : 0.88;
      eng.controls.target.set(0, ty, 0);

      switch (preset) {
        case 'front':
        case 'palm':
          eng.camera.position.set(0, ty + 0.12, dist);
          break;
        case 'back':
          eng.camera.position.set(0, ty + 0.12, -dist);
          break;
        case 'left':
        case 'pinky':
          eng.camera.position.set(dist, ty + 0.10, 0);
          break;
        case 'right':
        case 'thumb':
          eng.camera.position.set(-dist, ty + 0.10, 0);
          break;
        case 'top':
          eng.camera.position.set(0, ty + dist * 0.96, 0.18);
          break;
        case 'bottom':
          // True low-angle / underneath view (straight up for hands, dramatic worm's-eye for garments!)
          if (isHands) {
            eng.camera.position.set(0, ty - dist * 0.92, 0.28);
          } else {
            eng.camera.position.set(0, ty - dist * 0.62, dist * 0.78);
          }
          break;
        case 'threeQuarter':
          eng.camera.position.set(dist * 0.62, ty + 0.2, dist * 0.78);
          break;
      }
      eng.controls.update();
    };

    const handleCapturePNG = () => {
      const eng = engineRef.current;
      if (!eng) return;
      const url = eng.pipeline.captureDataUrl();
      const a = document.createElement('a');
      a.href = url;
      a.download = `garmentsim-${subject === 'hands' ? 'hand' : garmentId}-${Date.now()}.png`;
      a.click();
      showToast(lang === 'vi' ? 'Đã tải ảnh PNG!' : 'Captured PNG screenshot');
    };

    const handleSaveFolds = () => {
      const eng = engineRef.current;
      if (!eng) return;
      const payload: SavedFoldsPayload = {
        version: 1,
        garmentId,
        pose,
        options: garmentOptions,
        wind,
        positions: eng.cloth.exportPositions(),
      };
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `folds-${garmentId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(lang === 'vi' ? 'Đã lưu file nếp vải (.json)' : 'Saved folds (.json)');
    };

    const handleLoadFoldsFile = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result)) as SavedFoldsPayload;
          if (parsed && parsed.garmentId && Array.isArray(parsed.positions)) {
            onLoadSavedPayload(parsed);
            window.setTimeout(() => {
              const ok = engineRef.current?.cloth.importPositions(parsed.positions);
              showToast(
                ok
                  ? lang === 'vi'
                    ? 'Đã tải trạng thái nếp vải!'
                    : 'Loaded saved folds'
                  : lang === 'vi'
                    ? 'Tải tư thế & trang phục thành công'
                    : 'Restored garment & pose',
              );
            }, 80);
          }
        } catch {
          showToast(lang === 'vi' ? 'File JSON không hợp lệ' : 'Invalid fold file');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    };

    return (
      <div
        ref={containerRef}
        className="relative flex-1 min-h-[420px] lg:min-h-0 overflow-hidden select-none"
        style={{ backgroundColor: view.background }}
      >
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          style={{ cursor: cursorStyle }}
        />

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleLoadFoldsFile}
        />

        {/* Top-Right Vertical Cloth Interaction Toolbar */}
        {subject !== 'hands' && (
          <div className="absolute top-3.5 right-3.5 flex flex-col gap-1.5 z-10">
            <button
              type="button"
              title={t(lang, 'pullFabric')}
              onClick={() => setClothTool((m) => (m === 'pull' ? 'orbit' : 'pull'))}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shadow-sm transition-colors cursor-pointer ${
                clothTool === 'pull'
                  ? 'bg-neutral-950 border-neutral-950 text-white'
                  : 'bg-white/95 border-neutral-200 text-neutral-700 hover:bg-white hover:text-neutral-950'
              }`}
            >
              <Hand className="w-4 h-4" />
            </button>
            <button
              type="button"
              title={t(lang, 'saveFolds')}
              onClick={handleSaveFolds}
              className="w-9 h-9 rounded-xl border border-neutral-200 bg-white/95 hover:bg-white text-neutral-700 hover:text-neutral-950 flex items-center justify-center shadow-sm transition-colors cursor-pointer"
            >
              <Save className="w-4 h-4" />
            </button>
            <button
              type="button"
              title={t(lang, 'loadFolds')}
              onClick={() => fileInputRef.current?.click()}
              className="w-9 h-9 rounded-xl border border-neutral-200 bg-white/95 hover:bg-white text-neutral-700 hover:text-neutral-950 flex items-center justify-center shadow-sm transition-colors cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Contextual Hint & Selected Joint Badge (Body AND Hands!) */}
        {(clothTool === 'pull' || view.showJoints) && (
          <div className="absolute top-3.5 left-3.5 max-w-sm rounded-xl bg-white/92 backdrop-blur-xs border border-neutral-200/90 px-3 py-2 text-[11.5px] leading-snug text-neutral-700 shadow-xs pointer-events-none z-10 space-y-1">
            {view.showJoints && subject !== 'hands' && (
              <div className="font-semibold text-neutral-950 flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-amber-500" />
                {JOINT_LABELS[selectedJoint][lang]}
              </div>
            )}
            {view.showJoints && subject === 'hands' && (
              <div className="font-semibold text-neutral-950 flex items-center gap-1.5 capitalize">
                <span className="inline-block w-2 h-2 rounded-full bg-red-500" />
                {selectedHandJoint.side} {selectedHandJoint.finger} ({selectedHandJoint.joint})
              </div>
            )}
            <div>
              {clothTool === 'pull'
                ? t(lang, 'pullActiveHint')
                : subject === 'hands'
                  ? lang === 'vi'
                    ? 'Nhấp chọn khớp ngón tay bất kỳ · Kéo lên/xuống hoặc theo cung đỏ để gập ngón · Kéo vòng xanh để xòe ngón.'
                    : 'Click any finger knuckle dot to select · Drag up/down or along the red arc to flex · Drag the green ring to spread.'
                  : t(lang, 'jointsActiveHint')}
            </div>
          </div>
        )}

        {/* Live Numeric HUD Pill While Dragging Any 3D Joint / Axis / Arc */}
        {dragHudText && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-neutral-950/92 text-white px-4 py-1.5 text-[12px] font-mono-num font-medium shadow-md z-20 pointer-events-none">
            {dragHudText}
          </div>
        )}

        {/* Transient Toast */}
        {toastMsg && !dragHudText && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-neutral-950/90 text-white px-3.5 py-1.5 text-[12px] font-medium shadow-md z-20 pointer-events-none">
            {toastMsg}
          </div>
        )}

        {/* Centered Floating Bottom Pill Bar (Now Includes Top & Bottom Views!) */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 max-w-[96vw]">
          <div className="inline-flex items-center gap-0.5 rounded-full bg-white/95 backdrop-blur-xs border border-neutral-200/90 px-1.5 py-1 shadow-md text-[12px] font-medium text-neutral-700">
            {subject !== 'hands' ? (
              <>
                <button
                  type="button"
                  onClick={onToggleJoints}
                  className={`px-3 py-1 rounded-full transition-colors cursor-pointer ${
                    view.showJoints
                      ? 'bg-neutral-950 text-white'
                      : 'hover:bg-neutral-100 text-neutral-800'
                  }`}
                >
                  {t(lang, 'joints')}
                </button>
                <div className="w-px h-4 bg-neutral-200 mx-0.5" />
                {(
                  [
                    ['front', t(lang, 'front')],
                    ['back', t(lang, 'back')],
                    ['left', t(lang, 'left')],
                    ['right', t(lang, 'right')],
                    ['top', t(lang, 'top')],
                    ['bottom', t(lang, 'bottom')],
                    ['threeQuarter', '3/4'],
                  ] as Array<[CameraPreset, string]>
                ).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyCameraPreset(preset)}
                    className="px-2.5 py-1 rounded-full hover:bg-neutral-100 text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {label}
                  </button>
                ))}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onToggleJoints}
                  className={`px-3 py-1 rounded-full transition-colors cursor-pointer ${
                    view.showJoints
                      ? 'bg-neutral-950 text-white'
                      : 'hover:bg-neutral-100 text-neutral-800'
                  }`}
                >
                  {t(lang, 'joints')}
                </button>
                <div className="w-px h-4 bg-neutral-200 mx-0.5" />
                {(
                  [
                    ['palm', t(lang, 'palm')],
                    ['back', t(lang, 'back')],
                    ['thumb', t(lang, 'thumb')],
                    ['pinky', t(lang, 'pinky')],
                    ['top', t(lang, 'top')],
                    ['bottom', t(lang, 'bottom')],
                  ] as Array<[CameraPreset, string]>
                ).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyCameraPreset(preset)}
                    className="px-2.5 py-1 rounded-full hover:bg-neutral-100 text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {label}
                  </button>
                ))}
              </>
            )}

            <div className="w-px h-4 bg-neutral-200 mx-0.5" />

            <button
              type="button"
              title={t(lang, 'capture')}
              onClick={handleCapturePNG}
              className="p-1.5 rounded-full hover:bg-neutral-100 text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  },
);
