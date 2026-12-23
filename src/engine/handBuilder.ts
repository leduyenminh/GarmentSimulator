import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FingerName, HandJoints, HandState, HandStyle } from '../types/simulator';

const DEG2RAD = Math.PI / 180;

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
  public readonly realisticMat: THREE.MeshStandardMaterial;
  public readonly stylizedMat: THREE.MeshStandardMaterial;

  private realisticLeft: RealisticGLBHand;
  private realisticRight: RealisticGLBHand;
  private stylizedLeft: StylizedHandRig;
  private stylizedRight: StylizedHandRig;
  private lastStylizedMode: 'bjd' | 'planar' = 'bjd';

  constructor() {
    this.realisticMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f1c7a8'),
      roughness: 0.56,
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
  }
}
