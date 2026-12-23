import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Camera, FolderOpen, Hand, Save } from 'lucide-react';
import {
  BodyPose,
  CameraPreset,
  ClothToolMode,
  GarmentId,
  GarmentOptions,
  HandState,
  Language,
  LightingSettings,
  SavedFoldsPayload,
  ShadingSettings,
  SubjectMode,
  ViewSettings,
  WindSettings,
} from '../types/simulator';
import { MannequinRig } from '../engine/mannequinRig';
import { ClothSolver } from '../engine/clothSolver';
import { buildGarment } from '../engine/garmentBuilders';
import { HandsSceneRig } from '../engine/handBuilder';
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
  onChangePose: (next: BodyPose) => void;
  wind: WindSettings;
  shading: ShadingSettings;
  lighting: LightingSettings;
  view: ViewSettings;
  onToggleJoints: () => void;
  handState: HandState;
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

export const Viewport3D = React.forwardRef<ViewportHandle, Viewport3DProps>(
  (
    {
      lang,
      subject,
      garmentId,
      garmentOptions,
      clothBuildVersion,
      pose,
      onChangePose,
      wind,
      shading,
      lighting,
      view,
      onToggleJoints,
      handState,
      onLoadSavedPayload,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const [clothTool, setClothTool] = useState<ClothToolMode>('orbit');
    const [toastMsg, setToastMsg] = useState<string | null>(null);

    // Live refs for the 60fps animation loop
    const stateRef = useRef({
      subject,
      garmentId,
      garmentOptions,
      pose,
      wind,
      shading,
      lighting,
      view,
      handState,
      clothTool,
    });
    stateRef.current = {
      subject,
      garmentId,
      garmentOptions,
      pose,
      wind,
      shading,
      lighting,
      view,
      handState,
      clothTool,
    };

    const poseCallbackRef = useRef(onChangePose);
    poseCallbackRef.current = onChangePose;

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
      eng.mannequin.updatePose(st.pose, st.garmentOptions.cut);
      const built = buildGarment(st.garmentId, eng.mannequin.landmarks, st.garmentOptions);
      const palette = resolvePalette(st.garmentId, st.garmentOptions);
      eng.cloth.loadGarment(built, eng.mannequin.landmarks, palette, st.garmentOptions.creases);
      // Warm-start relaxation (18 quick substeps so initial folds settle immediately!)
      const calmWind: WindSettings = { ...st.wind, freeze: false, speed: Math.min(st.wind.speed, 0.5) };
      for (let i = 0; i < 16; i++) {
        eng.cloth.step(
          1 / 60,
          eng.mannequin.landmarks,
          eng.mannequin.getColliders(),
          st.garmentOptions.stiffness,
          st.garmentOptions.creases,
          calmWind,
          4,
        );
      }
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

    // Initialize Three.js scene, camera, controls, mannequin, cloth solver & hands
    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      const pipeline = new StudioRenderPipeline(canvas);
      const camera = new THREE.PerspectiveCamera(36, 1, 0.08, 40);
      camera.position.set(0.32, 1.16, 3.35);

      const controls = new OrbitControls(camera, canvas);
      controls.target.set(0, 0.86, 0);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 0.65;
      controls.maxDistance = 7.5;
      controls.update();

      const mannequin = new MannequinRig();
      const cloth = new ClothSolver();
      const hands = new HandsSceneRig();
      hands.group.visible = false;

      pipeline.scene.add(mannequin.root, cloth.group, hands.group);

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

      // Initial build
      rebuildActiveGarment();

      // Pointer interactions: Pull Fabric & 3D Shoulder/Joint Gizmo Dragging
      const raycaster = new THREE.Raycaster();
      const pointerNDC = new THREE.Vector2();
      const dragPlane = new THREE.Plane();
      const intersectPt = new THREE.Vector3();

      let activeMode: 'none' | 'pull' | 'joint' = 'none';
      let draggedJointId: string | null = null;
      let dragStartPos = new THREE.Vector3();
      let dragStartPose: BodyPose | null = null;

      const setPointerFromEvent = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const st = stateRef.current;
        if (st.subject === 'hands') return;
        setPointerFromEvent(e);
        raycaster.setFromCamera(pointerNDC, camera);

        // 1. Check 3D Joint Gizmo Handles first when Joints overlay is visible!
        if (st.view.showJoints) {
          const handleMeshes = mannequin.jointHandles.map((h) => h.mesh);
          const hits = raycaster.intersectObjects(handleMeshes, false);
          if (hits.length > 0) {
            const hit = hits[0];
            draggedJointId = hit.object.userData.handleId as string;
            activeMode = 'joint';
            controls.enabled = false;
            dragStartPos.copy(hit.object.position);
            dragStartPose = JSON.parse(JSON.stringify(st.pose)) as BodyPose;
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.object.position);
            canvas.setPointerCapture(e.pointerId);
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
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
            canvas.setPointerCapture(e.pointerId);
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (activeMode === 'none') return;
        setPointerFromEvent(e);
        raycaster.setFromCamera(pointerNDC, camera);
        if (!raycaster.ray.intersectPlane(dragPlane, intersectPt)) return;

        if (activeMode === 'pull') {
          cloth.moveGrab(intersectPt);
        } else if (activeMode === 'joint' && draggedJointId && dragStartPose) {
          const delta = intersectPt.clone().sub(dragStartPos);
          const next = JSON.parse(JSON.stringify(dragStartPose)) as BodyPose;

          if (draggedJointId === 'leftShoulderPos' || draggedJointId === 'rightShoulderPos') {
            const isLeft = draggedJointId === 'leftShoulderPos';
            const arm = isLeft ? next.leftArm : next.rightArm;
            arm.shoulderPos.elevation = THREE.MathUtils.clamp(
              Math.round((arm.shoulderPos.elevation + delta.y * 100) * 2) / 2,
              -5,
              8,
            );
            arm.shoulderPos.width = THREE.MathUtils.clamp(
              Math.round((arm.shoulderPos.width + (isLeft ? 1 : -1) * delta.x * 100) * 2) / 2,
              -4,
              5,
            );
            arm.shoulderPos.protraction = THREE.MathUtils.clamp(
              Math.round((arm.shoulderPos.protraction + delta.z * 100) * 2) / 2,
              -6,
              6,
            );
          } else if (draggedJointId === 'leftElbow' || draggedJointId === 'rightElbow') {
            const isLeft = draggedJointId === 'leftElbow';
            const arm = isLeft ? next.leftArm : next.rightArm;
            arm.shoulderRaiseFront = THREE.MathUtils.clamp(
              Math.round(arm.shoulderRaiseFront + delta.z * 260 + delta.y * 140),
              -50,
              175,
            );
            arm.shoulderRaiseSide = THREE.MathUtils.clamp(
              Math.round(arm.shoulderRaiseSide + (isLeft ? 1 : -1) * delta.x * 240 + delta.y * 120),
              -15,
              170,
            );
          } else if (draggedJointId === 'leftWrist' || draggedJointId === 'rightWrist') {
            const isLeft = draggedJointId === 'leftWrist';
            const arm = isLeft ? next.leftArm : next.rightArm;
            arm.elbowBend = THREE.MathUtils.clamp(
              Math.round(arm.elbowBend + delta.y * 280 + delta.z * 160),
              0,
              145,
            );
          } else if (draggedJointId === 'chest') {
            next.torso.sideBend = THREE.MathUtils.clamp(
              Math.round(next.torso.sideBend + delta.x * 140),
              -35,
              35,
            );
            next.torso.bend = THREE.MathUtils.clamp(
              Math.round(next.torso.bend + delta.z * 160),
              -35,
              60,
            );
          }

          poseCallbackRef.current(next);
        }
      };

      const onPointerUp = () => {
        if (activeMode === 'pull') {
          cloth.endGrab();
        }
        activeMode = 'none';
        draggedJointId = null;
        dragStartPose = null;
        controls.enabled = true;
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      // Animation loop
      let rafId = 0;
      let lastTime = performance.now();

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const st = stateRef.current;

        // Perspective FOV mapping (8..100 -> 18..76 deg)
        const targetFov = THREE.MathUtils.lerp(18, 76, (st.view.perspective - 8) / 92);
        if (Math.abs(camera.fov - targetFov) > 0.1) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }

        pipeline.applyLighting(st.lighting, st.view.background);

        if (st.subject === 'hands') {
          mannequin.root.visible = false;
          cloth.group.visible = false;
          hands.group.visible = true;
          hands.update(st.handState);
        } else {
          mannequin.root.visible = true;
          cloth.group.visible = true;
          hands.group.visible = false;
          mannequin.gizmoGroup.visible = st.view.showJoints;
          mannequin.updatePose(st.pose, st.garmentOptions.cut);
          cloth.step(
            dt,
            mannequin.landmarks,
            mannequin.getColliders(),
            st.garmentOptions.stiffness,
            st.garmentOptions.creases,
            st.wind,
            5,
          );
        }

        controls.update();
        pipeline.render(camera, st.shading, st.subject === 'hands' ? undefined : mannequin.gizmoGroup);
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

    // Rebuild garment mesh when garmentId or structural options change
    useEffect(() => {
      if (subject !== 'hands') {
        rebuildActiveGarment();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [garmentId, clothBuildVersion, subject]);

    // Update fabric color palette & crease roughness without rebuilding mesh
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const palette = resolvePalette(garmentId, garmentOptions);
      eng.cloth.updatePalette(palette, garmentOptions.creases);
    }, [garmentId, garmentOptions.colorMode, garmentOptions.customColor, garmentOptions.creases]);

    // Update rigid attachments (obi bow, brooches, belts) when pose shifts
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng || subject === 'hands') return;
      eng.mannequin.updatePose(pose, garmentOptions.cut);
      eng.cloth.updateRigidMeshes(eng.mannequin.landmarks);
    }, [pose, garmentOptions.cut, subject]);

    // Smooth camera recenter when switching between Hands (one/both) and Garments
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      if (subject === 'hands') {
        const dist = handState.count === 'both' ? 2.35 : 1.85;
        eng.camera.position.set(0, 1.16, dist);
        eng.controls.target.set(0, 1.14, 0);
      } else {
        eng.camera.position.set(0.35, 1.16, 3.35);
        eng.controls.target.set(0, 0.86, 0);
      }
      eng.controls.update();
    }, [subject, handState.count]);

    const applyCameraPreset = (preset: CameraPreset) => {
      const eng = engineRef.current;
      if (!eng) return;
      const isHands = subject === 'hands';
      const dist = isHands ? (handState.count === 'both' ? 2.35 : 1.85) : 3.35;
      const ty = isHands ? 1.14 : 0.86;
      eng.controls.target.set(0, ty, 0);

      switch (preset) {
        case 'front':
        case 'palm':
          eng.camera.position.set(0, ty + 0.14, dist);
          break;
        case 'back':
          eng.camera.position.set(0, ty + 0.14, -dist);
          break;
        case 'left':
        case 'pinky':
          eng.camera.position.set(dist, ty + 0.12, 0);
          break;
        case 'right':
        case 'thumb':
          eng.camera.position.set(-dist, ty + 0.12, 0);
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
          className={`w-full h-full block ${
            clothTool === 'pull' ? 'cursor-grab active:cursor-grabbing' : 'cursor-grab active:cursor-grabbing'
          }`}
        />

        {/* Hidden file picker for Load Folds */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleLoadFoldsFile}
        />

        {/* Top-Right Vertical Cloth Interaction Toolbar (HandRef Parity!) */}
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

        {/* Contextual Hint Banner when Pull Fabric or Joints Gizmos is Active */}
        {(clothTool === 'pull' || (view.showJoints && subject !== 'hands')) && (
          <div className="absolute top-3.5 left-3.5 max-w-xs rounded-xl bg-white/92 backdrop-blur-xs border border-neutral-200/90 px-3 py-2 text-[11.5px] leading-snug text-neutral-700 shadow-xs pointer-events-none z-10">
            {clothTool === 'pull' ? t(lang, 'pullActiveHint') : t(lang, 'jointsActiveHint')}
          </div>
        )}

        {/* Transient Toast */}
        {toastMsg && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-neutral-950/90 text-white px-3.5 py-1.5 text-[12px] font-medium shadow-md z-20 pointer-events-none">
            {toastMsg}
          </div>
        )}

        {/* Centered Floating Bottom Pill Bar (Exact HandRef Layout!) */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10">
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
                    ['threeQuarter', '3/4'],
                    ['back', t(lang, 'back')],
                    ['left', t(lang, 'left')],
                    ['right', t(lang, 'right')],
                  ] as Array<[CameraPreset, string]>
                ).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyCameraPreset(preset)}
                    className="px-2.5 py-1 rounded-full hover:bg-neutral-100 text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer"
                  >
                    {label}
                  </button>
                ))}
              </>
            ) : (
              (
                [
                  ['palm', t(lang, 'palm')],
                  ['back', t(lang, 'back')],
                  ['thumb', t(lang, 'thumb')],
                  ['pinky', t(lang, 'pinky')],
                ] as Array<[CameraPreset, string]>
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyCameraPreset(preset)}
                  className="px-3 py-1 rounded-full hover:bg-neutral-100 text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer"
                >
                  {label}
                </button>
              ))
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
