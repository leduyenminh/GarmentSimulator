import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FingerName, HandJoints, HandState, HandStyle } from '../types/simulator';

const DEG2RAD = Math.PI / 180;

export type HandJointSlot = 'base' | 'mid' | 'tip';

export interface SelectedHandJoint {
  side: 'left' | 'right';
  finger: FingerName;
  joint: HandJointSlot;
}

export interface HandGizmoPickable {
  side: 'left' | 'right';
  finger: FingerName;
  joint: HandJointSlot;
  widgetType: 'dot' | 'arcFlex' | 'arcSpread';
  hitMesh: THREE.Mesh;
}

const ALL_FINGERS: FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const ALL_JOINT_SLOTS: HandJointSlot[] = ['base', 'mid', 'tip'];

// WebXR generic-hand bone chain definitions
const FINGER_BONE_CHAINS: Record<FingerName, string[]> = {
  thumb: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  index: [
    'index-finger-metacarpal',
    'index-finger-phalanx-proximal',
    'index-finger-phalanx-intermediate',
    'index-finger-phalanx-distal',
    'index-finger-tip',
  ],
  middle: [
    'middle-finger-metacarpal',
    'middle-finger-phalanx-proximal',
    'middle-finger-phalanx-intermediate',
    'middle-finger-phalanx-distal',
    'middle-finger-tip',
  ],
  ring: [
    'ring-finger-metacarpal',
    'ring-finger-phalanx-proximal',
    'ring-finger-phalanx-intermediate',
    'ring-finger-phalanx-distal',
    'ring-finger-tip',
  ],
  pinky: [
    'pinky-finger-metacarpal',
    'pinky-finger-phalanx-proximal',
    'pinky-finger-phalanx-intermediate',
    'pinky-finger-phalanx-distal',
    'pinky-finger-tip',
  ],
};

interface BindPoseRecord {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  node: THREE.Object3D;
}

/**
 * Loads and drives the real continuous anatomical WebXR generic-hand SkinnedMesh GLB
 * (same MIT-licensed human hand base used by HandRef).
 */
class RealisticGLBHand {
  public readonly root = new THREE.Group();
  private ready = false;
  private side: 'left' | 'right';
  private bindMap = new Map<string, BindPoseRecord>();
  private meshRef: THREE.SkinnedMesh | null = null;
  private material: THREE.MeshStandardMaterial;
  private pendingJoints: HandJoints | null = null;
  private pendingBoniness = 30;

  constructor(side: 'left' | 'right', material: THREE.MeshStandardMaterial) {
    this.side = side;
    this.material = material;

    // Orient WebXR GLB so fingers point +Y (up) and palm faces +Z (toward front camera)
    const orientContainer = new THREE.Group();
    if (side === 'right') {
      // right.glb: fingers -Y, palm -X, thumb -Z -> rotZ(PI) then rotY(-PI/2) => fingers +Y, palm +Z, thumb +X
      orientContainer.rotation.order = 'YXZ';
      orientContainer.rotation.set(0, -Math.PI / 2, Math.PI);
    } else {
      // left.glb: fingers -Y, palm +X, thumb -Z -> rotZ(PI) then rotY(+PI/2) => fingers +Y, palm +Z, thumb -X
      orientContainer.rotation.order = 'YXZ';
      orientContainer.rotation.set(0, Math.PI / 2, Math.PI);
    }
    orientContainer.scale.setScalar(2.45);
    orientContainer.position.set(0, 0.08, 0);
    this.root.add(orientContainer);

    const loader = new GLTFLoader();
    const url = side === 'right' ? '/models/hand-right.glb' : '/models/hand-left.glb';

    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        model.traverse((obj) => {
          if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
            const sm = obj as THREE.SkinnedMesh;
            sm.material = this.material;
            sm.castShadow = true;
            sm.receiveShadow = true;
            sm.frustumCulled = false;
            this.meshRef = sm;
          }
          if (obj.name) {
            this.bindMap.set(obj.name, {
              pos: obj.position.clone(),
              quat: obj.quaternion.clone(),
              node: obj,
            });
          }
        });
        orientContainer.add(model);
        this.ready = true;
        if (this.pendingJoints) {
          this.applyJoints(this.pendingJoints, this.pendingBoniness);
        }
      },
      undefined,
      (err) => {
        console.warn(`Could not load ${url}:`, err);
      },
    );
  }

  public getJointWorldPos(finger: FingerName, joint: HandJointSlot, out: THREE.Vector3): boolean {
    if (!this.ready) return false;
    const chain = FINGER_BONE_CHAINS[finger];
    const isThumb = finger === 'thumb';
    const boneName = isThumb
      ? joint === 'base'
        ? chain[0]
        : joint === 'mid'
          ? chain[1]
          : chain[2]
      : joint === 'base'
        ? chain[1]
        : joint === 'mid'
          ? chain[2]
          : chain[3];
    const rec = this.bindMap.get(boneName);
    if (!rec) return false;
    rec.node.getWorldPosition(out);
    return true;
  }

  public getTipWorldPos(finger: FingerName, out: THREE.Vector3): boolean {
    if (!this.ready) return false;
    const chain = FINGER_BONE_CHAINS[finger];
    const rec = this.bindMap.get(chain[chain.length - 1]);
    if (!rec) return false;
    rec.node.getWorldPosition(out);
    return true;
  }

  public getWristWorldPos(out: THREE.Vector3): boolean {
    if (!this.ready) return false;
    const rec = this.bindMap.get('wrist');
    if (!rec) return false;
    rec.node.getWorldPosition(out);
    return true;
  }

  public applyJoints(joints: HandJoints, boniness: number) {
    this.pendingJoints = joints;
    this.pendingBoniness = boniness;
    if (!this.ready) return;

    const isRight = this.side === 'right';
    const spreadSign = isRight ? 1 : -1;
    // Subtle bone scale slimming for Boniness slider (0 = fuller/softer, 100 = lean/bony)
    const boneWidth = 1.06 - (boniness / 100) * 0.16;

    const qFlex = new THREE.Quaternion();
    const qSpread = new THREE.Quaternion();
    const qDelta = new THREE.Quaternion();
    const relPos = new THREE.Vector3();

    (['thumb', 'index', 'middle', 'ring', 'pinky'] as FingerName[]).forEach((finger) => {
      const chain = FINGER_BONE_CHAINS[finger];
      const j = joints[finger];
      if (!chain || !j) return;

      // Reset chain to bind pose first, then propagate FK rotations cleanly down the sibling bones
      const isThumb = finger === 'thumb';

      // Per-joint angles along the chain
      // Non-thumb: [metacarpal(0), proximal(MCP), intermediate(PIP), distal(DIP), tip]
      // Thumb:     [metacarpal(CMC), proximal(MCP), distal(IP), tip]
      const flexDegs = isThumb
        ? [j.baseFlex * 0.85, j.midFlex, j.tipFlex, 0]
        : [0, j.baseFlex, j.midFlex, j.tipFlex, 0];
      const spreadDegs = isThumb
        ? [j.baseSpread * 0.85, j.baseSpread * 0.25, 0, 0]
        : [0, j.baseSpread, 0, 0, 0];

      // Maintain accumulated world-in-Armature transform delta from parent joint
      let parentBindPos = new THREE.Vector3();
      let parentCurPos = new THREE.Vector3();
      let accRot = new THREE.Quaternion(); // identity

      for (let i = 0; i < chain.length; i++) {
        const rec = this.bindMap.get(chain[i]);
        if (!rec) continue;

        const curPos = rec.pos.clone();
        if (i > 0) {
          // Rotate bind-pose bone segment vector by parent's accumulated rotation
          relPos.subVectors(rec.pos, parentBindPos).applyQuaternion(accRot);
          curPos.copy(parentCurPos).add(relPos);
        }

        // Compute local rotation around this joint's bind-rotated local axes!
        const curBaseQuat = accRot.clone().multiply(rec.quat);
        const flexRad = -flexDegs[i] * DEG2RAD; // Negative X rotates -Z fingertip toward -Y palm!
        const spreadRad = spreadSign * spreadDegs[i] * DEG2RAD;

        // For thumb CMC, include gentle opposition roll around local Z
        qFlex.setFromAxisAngle(new THREE.Vector3(1, 0, 0), flexRad);
        qSpread.setFromAxisAngle(new THREE.Vector3(0, 1, 0), spreadRad);
        qDelta.copy(qSpread).multiply(qFlex);

        if (isThumb && i === 0) {
          const qOpp = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 0, 1),
            spreadSign * j.baseFlex * 0.35 * DEG2RAD,
          );
          qDelta.premultiply(qOpp);
        }

        // Convert local delta to Armature-space incremental rotation:
        // newQuat = curBaseQuat * qDelta  =>  armatureDelta = curBaseQuat * qDelta * curBaseQuat^-1
        const newQuat = curBaseQuat.clone().multiply(qDelta);
        const invCurBase = curBaseQuat.clone().invert();
        const armStep = newQuat.clone().multiply(invCurBase);

        rec.node.position.copy(curPos);
        rec.node.quaternion.copy(newQuat);

        // Apply subtle boniness scale to phalanges (not wrist/metacarpal)
        if (i >= 1 && i < chain.length - 1) {
          rec.node.scale.set(boneWidth, boneWidth, 1.0);
        } else {
          rec.node.scale.set(1, 1, 1);
        }

        // Propagate to child
        parentBindPos.copy(rec.pos);
        parentCurPos.copy(curPos);
        accRot.premultiply(armStep);
      }
    });

    if (this.meshRef) {
      this.meshRef.skeleton.update();
    }
  }
}

// ============================================================================
// Stylized BJD & Planar Reference Hand (for artist block-in & doll modes)
// ============================================================================

interface FingerChain {
  basePivot: THREE.Group;
  midPivot: THREE.Group;
  tipPivot: THREE.Group;
}

class StylizedHandRig {
  public readonly root = new THREE.Group();
  private chains: Record<FingerName, FingerChain> = {} as Record<FingerName, FingerChain>;
  private material: THREE.MeshStandardMaterial;
  private jointMat: THREE.MeshStandardMaterial;
  private sideSign: 1 | -1;

  constructor(side: 'left' | 'right', material: THREE.MeshStandardMaterial) {
    this.sideSign = side === 'right' ? 1 : -1;
    this.material = material;
    this.jointMat = material.clone();
    this.rebuildGeometry('bjd');
  }

  public rebuildGeometry(style: 'bjd' | 'planar') {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    const isPlanar = style === 'planar';
    this.material.flatShading = isPlanar;
    this.material.needsUpdate = true;
    this.jointMat.color.copy(this.material.color).multiplyScalar(isPlanar ? 0.96 : 0.86);
    this.jointMat.flatShading = isPlanar;
    this.jointMat.needsUpdate = true;

    const segs = isPlanar ? 6 : 18;
    const s = this.sideSign;

    const wristGeo = isPlanar
      ? new THREE.BoxGeometry(0.11, 0.095, 0.062)
      : new THREE.CylinderGeometry(0.052, 0.056, 0.11, segs);
    const wrist = new THREE.Mesh(wristGeo, this.material);
    wrist.position.set(0, -0.055, 0);
    if (!isPlanar) wrist.scale.set(1.15, 1, 0.72);
    wrist.castShadow = true;
    this.root.add(wrist);

    const palmGeo = new THREE.BoxGeometry(0.162, 0.172, 0.052);
    const palm = new THREE.Mesh(palmGeo, this.material);
    palm.position.set(0, 0.086, 0);
    palm.castShadow = true;
    this.root.add(palm);

    const fingerSpecs: Array<{
      name: FingerName;
      x: number;
      y: number;
      lengths: [number, number, number];
      radii: [number, number, number];
    }> = [
      { name: 'index', x: s * 0.058, y: 0.174, lengths: [0.086, 0.052, 0.038], radii: [0.019, 0.016, 0.013] },
      { name: 'middle', x: s * 0.018, y: 0.179, lengths: [0.096, 0.058, 0.040], radii: [0.020, 0.017, 0.013] },
      { name: 'ring', x: -s * 0.022, y: 0.173, lengths: [0.088, 0.053, 0.038], radii: [0.018, 0.015, 0.012] },
      { name: 'pinky', x: -s * 0.062, y: 0.160, lengths: [0.068, 0.042, 0.032], radii: [0.015, 0.013, 0.010] },
    ];

    const makeSeg = (len: number, rTop: number, rBot: number) => {
      const g = isPlanar
        ? new THREE.BoxGeometry(rBot * 1.85, len, rBot * 1.65)
        : new THREE.CylinderGeometry(rTop, rBot, len, segs);
      g.translate(0, len / 2, 0);
      const m = new THREE.Mesh(g, this.material);
      m.castShadow = true;
      return m;
    };
    const makeBall = (r: number) => {
      const m = new THREE.Mesh(
        isPlanar ? new THREE.OctahedronGeometry(r * 1.1, 0) : new THREE.SphereGeometry(r * 1.12, segs, 10),
        this.jointMat,
      );
      m.castShadow = true;
      return m;
    };

    for (const f of fingerSpecs) {
      const basePivot = new THREE.Group();
      basePivot.position.set(f.x, f.y, 0);
      this.root.add(basePivot);
      basePivot.add(makeBall(f.radii[0]), makeSeg(f.lengths[0], f.radii[1], f.radii[0]));

      const midPivot = new THREE.Group();
      midPivot.position.set(0, f.lengths[0], 0);
      basePivot.add(midPivot);
      midPivot.add(makeBall(f.radii[1]), makeSeg(f.lengths[1], f.radii[2], f.radii[1]));

      const tipPivot = new THREE.Group();
      tipPivot.position.set(0, f.lengths[1], 0);
      midPivot.add(tipPivot);
      tipPivot.add(makeBall(f.radii[2]), makeSeg(f.lengths[2], f.radii[2] * 0.72, f.radii[2]));

      this.chains[f.name] = { basePivot, midPivot, tipPivot };
    }

    const thumbAnchor = new THREE.Group();
    thumbAnchor.position.set(s * 0.070, 0.036, 0.020);
    thumbAnchor.rotation.set(0.28, -s * 0.65, -s * 0.42);
    this.root.add(thumbAnchor);

    const thumbBase = new THREE.Group();
    thumbAnchor.add(thumbBase);
    thumbBase.add(makeBall(0.022), makeSeg(0.068, 0.020, 0.024));

    const thumbMid = new THREE.Group();
    thumbMid.position.set(0, 0.068, 0);
    thumbBase.add(thumbMid);
    thumbMid.add(makeBall(0.019), makeSeg(0.056, 0.017, 0.020));

    const thumbTip = new THREE.Group();
    thumbTip.position.set(0, 0.056, 0);
    thumbMid.add(thumbTip);
    thumbTip.add(makeBall(0.016), makeSeg(0.044, 0.013, 0.017));

    this.chains.thumb = { basePivot: thumbBase, midPivot: thumbMid, tipPivot: thumbTip };
  }

  public getJointWorldPos(finger: FingerName, joint: HandJointSlot, out: THREE.Vector3): boolean {
    const c = this.chains[finger];
    if (!c) return false;
    const obj = joint === 'base' ? c.basePivot : joint === 'mid' ? c.midPivot : c.tipPivot;
    obj.getWorldPosition(out);
    return true;
  }

  public getTipWorldPos(finger: FingerName, out: THREE.Vector3): boolean {
    const c = this.chains[finger];
    if (!c) return false;
    out.set(0, 0.036, 0);
    c.tipPivot.localToWorld(out);
    return true;
  }

  public getWristWorldPos(out: THREE.Vector3): boolean {
    out.set(0, -0.02, 0);
    this.root.localToWorld(out);
    return true;
  }

  public applyJoints(joints: HandJoints) {
    const s = this.sideSign;
    (['index', 'middle', 'ring', 'pinky'] as FingerName[]).forEach((name) => {
      const c = this.chains[name];
      const j = joints[name];
      if (!c || !j) return;
      c.basePivot.rotation.set(j.baseFlex * DEG2RAD, 0, -s * j.baseSpread * DEG2RAD);
      c.midPivot.rotation.set(j.midFlex * DEG2RAD, 0, 0);
      c.tipPivot.rotation.set(j.tipFlex * DEG2RAD, 0, 0);
    });
    const tc = this.chains.thumb;
    const tj = joints.thumb;
    if (tc && tj) {
      tc.basePivot.rotation.set(tj.baseFlex * DEG2RAD, s * tj.baseFlex * 0.35 * DEG2RAD, -s * tj.baseSpread * DEG2RAD);
      tc.midPivot.rotation.set(tj.midFlex * DEG2RAD, 0, 0);
      tc.tipPivot.rotation.set(tj.tipFlex * DEG2RAD, 0, 0);
    }
  }
}

export class HandsSceneRig {
  public readonly group = new THREE.Group();
  public readonly gizmoGroup = new THREE.Group();
  public readonly pickables: HandGizmoPickable[] = [];
  public readonly realisticMat: THREE.MeshStandardMaterial;
  public readonly stylizedMat: THREE.MeshStandardMaterial;

  private realisticLeft: RealisticGLBHand;
  private realisticRight: RealisticGLBHand;
  private stylizedLeft: StylizedHandRig;
  private stylizedRight: StylizedHandRig;
  private lastStylizedMode: 'bjd' | 'planar' = 'bjd';

  // Interactive 3D Finger Joint Gizmos (same UX as Body Joints!)
  private boneLines!: THREE.LineSegments;
  private dotMap = new Map<string, { grp: THREE.Group; core: THREE.Mesh; ring: THREE.Mesh; hit: THREE.Mesh }>();
  private activeArcGroup = new THREE.Group();
  private flexArcMesh!: THREE.Mesh;
  private flexArcHit!: THREE.Mesh;
  private spreadRingGroup = new THREE.Group();
  private spreadRingHit!: THREE.Mesh;

  public selectedJoint: SelectedHandJoint = { side: 'right', finger: 'index', joint: 'mid' };
  public hoveredKey: string | null = null;

  constructor() {
    this.realisticMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f1c7a8'),
      roughness: 0.54,
      metalness: 0.01,
    });
    this.stylizedMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f1c7a8'),
      roughness: 0.65,
      metalness: 0.02,
    });

    this.realisticLeft = new RealisticGLBHand('left', this.realisticMat);
    this.realisticRight = new RealisticGLBHand('right', this.realisticMat);
    this.stylizedLeft = new StylizedHandRig('left', this.stylizedMat);
    this.stylizedRight = new StylizedHandRig('right', this.stylizedMat);

    this.group.add(
      this.realisticLeft.root,
      this.realisticRight.root,
      this.stylizedLeft.root,
      this.stylizedRight.root,
    );
    this.group.position.set(0, 0.94, 0);
    this.group.scale.setScalar(1.9);

    this.gizmoGroup.visible = false;
    this.buildFingerGizmos();
  }

  private buildFingerGizmos() {
    // 2 hands * 5 fingers * 4 segments = 40 line segments = 80 vertices
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(80 * 3), 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      depthTest: false,
      transparent: true,
      opacity: 0.82,
    });
    this.boneLines = new THREE.LineSegments(lineGeo, lineMat);
    this.boneLines.renderOrder = 995;
    this.gizmoGroup.add(this.boneLines);

    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    });

    for (const side of ['left', 'right'] as const) {
      for (const finger of ALL_FINGERS) {
        for (const joint of ALL_JOINT_SLOTS) {
          const key = `${side}:${finger}:${joint}`;
          const grp = new THREE.Group();
          const color = joint === 'base' ? 0xf59e0b : joint === 'mid' ? 0x0284c7 : 0xef4444;
          const core = new THREE.Mesh(
            new THREE.SphereGeometry(joint === 'base' ? 0.014 : 0.011, 14, 10),
            new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.96 }),
          );
          core.renderOrder = 1002;
          grp.add(core);

          const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.017, 0.023, 24),
            new THREE.MeshBasicMaterial({
              color: 0x111827,
              side: THREE.DoubleSide,
              depthTest: false,
              transparent: true,
              opacity: 0.92,
            }),
          );
          ring.renderOrder = 1001;
          ring.visible = false;
          grp.add(ring);

          const hit = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), hitMat);
          hit.renderOrder = 1003;
          hit.userData = { side, finger, joint, widgetType: 'dot' };
          grp.add(hit);

          this.gizmoGroup.add(grp);
          this.dotMap.set(key, { grp, core, ring, hit });
          this.pickables.push({ side, finger, joint, widgetType: 'dot', hitMesh: hit });
        }
      }
    }

    // Active Finger Joint Arc Manipulators (Red Flexion Arc + Green Spread Ring)
    const arcR = 0.068;
    this.flexArcMesh = new THREE.Mesh(
      new THREE.TorusGeometry(arcR, 0.0032, 8, 32, Math.PI * 1.15),
      new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false, transparent: true, opacity: 0.94 }),
    );
    this.flexArcMesh.rotation.y = Math.PI / 2;
    this.flexArcMesh.rotation.x = -Math.PI * 0.55;
    this.flexArcMesh.renderOrder = 1000;
    this.activeArcGroup.add(this.flexArcMesh);

    this.flexArcHit = new THREE.Mesh(
      new THREE.TorusGeometry(arcR, 0.016, 8, 24, Math.PI * 1.15),
      hitMat,
    );
    this.flexArcHit.rotation.copy(this.flexArcMesh.rotation);
    this.flexArcHit.userData = { ...this.selectedJoint, widgetType: 'arcFlex' };
    this.activeArcGroup.add(this.flexArcHit);

    const greenRing = new THREE.Mesh(
      new THREE.TorusGeometry(arcR * 0.85, 0.003, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0x10b981, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    greenRing.renderOrder = 1000;
    this.spreadRingGroup.add(greenRing);

    this.spreadRingHit = new THREE.Mesh(new THREE.TorusGeometry(arcR * 0.85, 0.015, 8, 24), hitMat);
    this.spreadRingHit.userData = { ...this.selectedJoint, widgetType: 'arcSpread' };
    this.spreadRingGroup.add(this.spreadRingHit);

    this.activeArcGroup.add(this.spreadRingGroup);
    this.gizmoGroup.add(this.activeArcGroup);

    this.pickables.push(
      { ...this.selectedJoint, widgetType: 'arcFlex', hitMesh: this.flexArcHit },
      { ...this.selectedJoint, widgetType: 'arcSpread', hitMesh: this.spreadRingHit },
    );
  }

  public setSelectedJoint(sel: SelectedHandJoint) {
    this.selectedJoint = sel;
    this.flexArcHit.userData = { ...sel, widgetType: 'arcFlex' };
    this.spreadRingHit.userData = { ...sel, widgetType: 'arcSpread' };
  }

  public setHoveredKey(key: string | null) {
    this.hoveredKey = key;
  }

  public orientGizmosToCamera(camera: THREE.Camera) {
    for (const item of this.dotMap.values()) {
      item.ring.quaternion.copy(camera.quaternion);
    }
  }

  public update(state: HandState) {
    this.realisticMat.color.set(state.skinColor);
    this.stylizedMat.color.set(state.skinColor);

    const isRealistic = state.style === 'realistic';
    const showBoth = state.count === 'both';
    const showLeft = showBoth || state.activeSide === 'left';
    const showRight = showBoth || state.activeSide === 'right';
    const spreadX = showBoth ? 0.21 : 0;

    if (state.style !== 'realistic' && state.style !== this.lastStylizedMode) {
      this.stylizedLeft.rebuildGeometry(state.style);
      this.stylizedRight.rebuildGeometry(state.style);
      this.lastStylizedMode = state.style;
    }

    this.realisticLeft.root.visible = isRealistic && showLeft;
    this.realisticRight.root.visible = isRealistic && showRight;
    this.stylizedLeft.root.visible = !isRealistic && showLeft;
    this.stylizedRight.root.visible = !isRealistic && showRight;

    this.realisticLeft.root.position.set(-spreadX, 0, 0);
    this.realisticRight.root.position.set(spreadX, 0, 0);
    this.stylizedLeft.root.position.set(-spreadX, 0, 0);
    this.stylizedRight.root.position.set(spreadX, 0, 0);

    if (isRealistic) {
      this.realisticLeft.applyJoints(state.leftJoints, state.boniness);
      this.realisticRight.applyJoints(state.rightJoints, state.boniness);
    } else {
      this.stylizedLeft.applyJoints(state.leftJoints);
      this.stylizedRight.applyJoints(state.rightJoints);
    }

    // Update 3D Finger Joint Gizmos whenever visible
    if (this.gizmoGroup.visible) {
      this.group.updateMatrixWorld(true);
      this.updateFingerGizmos(isRealistic, showLeft, showRight);
    }
  }

  private updateFingerGizmos(isRealistic: boolean, showLeft: boolean, showRight: boolean) {
    const posAttr = this.boneLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    arr.fill(0);
    let cursor = 0;

    const pWrist = new THREE.Vector3();
    const pBase = new THREE.Vector3();
    const pMid = new THREE.Vector3();
    const pTip = new THREE.Vector3();
    const pEnd = new THREE.Vector3();

    const pushSeg = (a: THREE.Vector3, b: THREE.Vector3) => {
      arr[cursor++] = a.x; arr[cursor++] = a.y; arr[cursor++] = a.z;
      arr[cursor++] = b.x; arr[cursor++] = b.y; arr[cursor++] = b.z;
    };

    let activeArcSet = false;
    const selKey = `${this.selectedJoint.side}:${this.selectedJoint.finger}:${this.selectedJoint.joint}`;

    for (const side of ['left', 'right'] as const) {
      const visible = side === 'left' ? showLeft : showRight;
      const rig =
        side === 'left'
          ? isRealistic
            ? this.realisticLeft
            : this.stylizedLeft
          : isRealistic
            ? this.realisticRight
            : this.stylizedRight;

      const hasWrist = visible && rig.getWristWorldPos(pWrist);

      for (const finger of ALL_FINGERS) {
        const okBase = visible && rig.getJointWorldPos(finger, 'base', pBase);
        const okMid = visible && rig.getJointWorldPos(finger, 'mid', pMid);
        const okTip = visible && rig.getJointWorldPos(finger, 'tip', pTip);
        const okEnd = visible && rig.getTipWorldPos(finger, pEnd);

        if (okBase && okMid && okTip && okEnd) {
          if (hasWrist) pushSeg(pWrist, pBase);
          pushSeg(pBase, pMid);
          pushSeg(pMid, pTip);
          pushSeg(pTip, pEnd);
        }

        const slotPositions: Record<HandJointSlot, [boolean, THREE.Vector3]> = {
          base: [okBase, pBase],
          mid: [okMid, pMid],
          tip: [okTip, pTip],
        };

        for (const joint of ALL_JOINT_SLOTS) {
          const key = `${side}:${finger}:${joint}`;
          const dot = this.dotMap.get(key)!;
          const [ok, pt] = slotPositions[joint];
          dot.grp.visible = ok;
          if (ok) {
            dot.grp.position.copy(pt);
            const isSel = key === selKey;
            const isHov = key === this.hoveredKey;
            dot.ring.visible = isSel || isHov;
            (dot.ring.material as THREE.MeshBasicMaterial).color.setHex(
              isSel ? 0x111827 : 0x38bdf8,
            );
            dot.core.scale.setScalar(isSel ? 1.3 : isHov ? 1.18 : 1.0);
            if (isSel) {
              this.activeArcGroup.visible = true;
              this.activeArcGroup.position.copy(pt);
              this.spreadRingGroup.visible = joint === 'base';
              activeArcSet = true;
            }
          }
        }
      }
    }

    if (!activeArcSet) {
      this.activeArcGroup.visible = false;
    }
    posAttr.needsUpdate = true;
  }
}
