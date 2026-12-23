import * as THREE from 'three';
import { FingerName, HandJoints, HandState, HandStyle } from '../types/simulator';

const DEG2RAD = Math.PI / 180;

interface FingerChain {
  basePivot: THREE.Group;
  midPivot: THREE.Group;
  tipPivot: THREE.Group;
  knuckleMesh?: THREE.Mesh;
}

class SingleHandRig {
  public readonly root = new THREE.Group();
  private chains: Record<FingerName, FingerChain> = {} as Record<FingerName, FingerChain>;
  private material: THREE.MeshStandardMaterial;
  private jointMat: THREE.MeshStandardMaterial;
  private sideSign: 1 | -1; // +1 right hand, -1 left hand (mirrored X)

  constructor(side: 'left' | 'right', material: THREE.MeshStandardMaterial) {
    this.sideSign = side === 'right' ? 1 : -1;
    this.material = material;
    this.jointMat = material.clone();
    this.rebuildGeometry('realistic', 30);
  }

  public rebuildGeometry(style: HandStyle, boniness: number) {
    while (this.root.children.length > 0) {
      const c = this.root.children[0];
      this.root.remove(c);
    }

    const isPlanar = style === 'planar';
    const isBJD = style === 'bjd';
    const slim = 1 - (boniness / 100) * 0.24;
    const knuckleScale = 1 + (boniness / 100) * 0.22;

    this.material.flatShading = isPlanar;
    this.material.needsUpdate = true;
    this.jointMat.color.copy(this.material.color).multiplyScalar(isBJD ? 0.88 : 1.0);
    this.jointMat.flatShading = isPlanar;
    this.jointMat.needsUpdate = true;

    const segs = isPlanar ? 6 : 18;
    const s = this.sideSign;

    // Wrist carpal base
    const wristGeo = isPlanar
      ? new THREE.BoxGeometry(0.115 * slim, 0.095, 0.068 * slim)
      : new THREE.CylinderGeometry(0.056 * slim, 0.058 * slim, 0.11, segs);
    const wrist = new THREE.Mesh(wristGeo, this.material);
    wrist.position.set(0, -0.055, 0);
    if (!isPlanar) wrist.scale.set(1.15, 1, 0.72);
    wrist.castShadow = true;
    wrist.receiveShadow = true;
    this.root.add(wrist);

    // Sculpted palm metacarpal volume (smooth organic rounded cushion in Realistic/BJD, crisp planes in Planar)
    let palmGeo: THREE.BufferGeometry;
    if (isPlanar) {
      palmGeo = new THREE.BoxGeometry(0.164 * slim, 0.172, 0.054 * slim);
    } else {
      palmGeo = new THREE.SphereGeometry(1, 24, 18);
      const pos = palmGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        // Sculpt sphere into an anatomical flattened tapered palm
        const widthTaper = 0.088 * slim * (0.86 + 0.18 * vy);
        const heightScale = 0.096;
        const depthScale = 0.032 * slim * (1 - 0.15 * Math.abs(vx));
        const palmCup = (1 - vx * vx) * -0.008;
        pos.setXYZ(i, vx * widthTaper, vy * heightScale, vz * depthScale + palmCup);
      }
      palmGeo.computeVertexNormals();
    }
    const palm = new THREE.Mesh(palmGeo, this.material);
    palm.position.set(0, 0.086, 0);
    palm.castShadow = true;
    palm.receiveShadow = true;
    this.root.add(palm);

    // Subtle integrated thenar mound (blended smoothly into palm)
    const thenar = new THREE.Mesh(
      isPlanar ? new THREE.BoxGeometry(0.054, 0.085, 0.048) : new THREE.SphereGeometry(0.036 * slim, segs, 12),
      this.material,
    );
    thenar.position.set(-s * 0.046, 0.048, 0.016);
    thenar.scale.set(0.95, 1.35, 0.72);
    thenar.castShadow = true;
    this.root.add(thenar);

    // Four fingers: Index, Middle, Ring, Pinky
    const fingerSpecs: Array<{
      name: FingerName;
      x: number;
      y: number;
      lengths: [number, number, number];
      radii: [number, number, number];
    }> = [
      { name: 'index', x: -s * 0.060, y: 0.175, lengths: [0.086, 0.052, 0.038], radii: [0.020, 0.017, 0.014] },
      { name: 'middle', x: -s * 0.018, y: 0.180, lengths: [0.096, 0.058, 0.040], radii: [0.021, 0.018, 0.014] },
      { name: 'ring', x: s * 0.024, y: 0.174, lengths: [0.088, 0.053, 0.038], radii: [0.019, 0.016, 0.013] },
      { name: 'pinky', x: s * 0.064, y: 0.160, lengths: [0.068, 0.042, 0.032], radii: [0.016, 0.014, 0.011] },
    ];

    const makeSegment = (len: number, rTop: number, rBot: number) => {
      const avgR = ((rTop + rBot) * 0.5) * slim;
      const g = isPlanar
        ? new THREE.BoxGeometry(rBot * 1.85 * slim, len, rBot * 1.65 * slim)
        : new THREE.CapsuleGeometry(avgR, Math.max(0.006, len - avgR * 0.9), 8, segs);
      g.translate(0, len / 2, 0);
      const m = new THREE.Mesh(g, this.material);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    const makeJointBall = (r: number) => {
      const radiusScale = isBJD ? 1.12 : 0.92;
      const m = new THREE.Mesh(
        isPlanar ? new THREE.OctahedronGeometry(r * 1.15, 0) : new THREE.SphereGeometry(r * radiusScale * knuckleScale * slim, segs, 10),
        isBJD ? this.jointMat : this.material,
      );
      m.castShadow = true;
      return m;
    };

    for (const f of fingerSpecs) {
      const basePivot = new THREE.Group();
      basePivot.position.set(f.x, f.y, 0);
      this.root.add(basePivot);

      const mcpBall = makeJointBall(f.radii[0] * (isBJD ? 1.12 : 1.0));
      basePivot.add(mcpBall);
      basePivot.add(makeSegment(f.lengths[0], f.radii[1], f.radii[0]));

      const midPivot = new THREE.Group();
      midPivot.position.set(0, f.lengths[0], 0);
      basePivot.add(midPivot);

      midPivot.add(makeJointBall(f.radii[1] * (isBJD ? 1.1 : 0.96)));
      midPivot.add(makeSegment(f.lengths[1], f.radii[2], f.radii[1]));

      const tipPivot = new THREE.Group();
      tipPivot.position.set(0, f.lengths[1], 0);
      midPivot.add(tipPivot);

      tipPivot.add(makeJointBall(f.radii[2] * (isBJD ? 1.08 : 0.92)));
      tipPivot.add(makeSegment(f.lengths[2], f.radii[2] * 0.72, f.radii[2]));

      // Rounded fingertip cap
      const tipCap = new THREE.Mesh(
        isPlanar ? new THREE.BoxGeometry(f.radii[2] * 1.3, 0.014, f.radii[2] * 1.1) : new THREE.SphereGeometry(f.radii[2] * 0.78 * slim, segs, 10),
        this.material,
      );
      tipCap.position.set(0, f.lengths[2], 0);
      tipPivot.add(tipCap);

      this.chains[f.name] = { basePivot, midPivot, tipPivot, knuckleMesh: mcpBall };
    }

    // Thumb (CMC -> MCP -> IP, angled anatomically at palm base!)
    const thumbAnchor = new THREE.Group();
    thumbAnchor.position.set(-s * 0.072, 0.036, 0.022);
    thumbAnchor.rotation.set(0.28, s * 0.65, s * 0.42);
    this.root.add(thumbAnchor);

    const thumbBase = new THREE.Group();
    thumbAnchor.add(thumbBase);
    thumbBase.add(makeJointBall(0.024));
    thumbBase.add(makeSegment(0.068, 0.021, 0.025));

    const thumbMid = new THREE.Group();
    thumbMid.position.set(0, 0.068, 0);
    thumbBase.add(thumbMid);
    thumbMid.add(makeJointBall(0.021));
    thumbMid.add(makeSegment(0.056, 0.018, 0.021));

    const thumbTip = new THREE.Group();
    thumbTip.position.set(0, 0.056, 0);
    thumbMid.add(thumbTip);
    thumbTip.add(makeJointBall(0.017));
    thumbTip.add(makeSegment(0.044, 0.014, 0.018));

    const thumbCap = new THREE.Mesh(
      isPlanar ? new THREE.BoxGeometry(0.022, 0.016, 0.018) : new THREE.SphereGeometry(0.015 * slim, segs, 10),
      this.material,
    );
    thumbCap.position.set(0, 0.044, 0);
    thumbTip.add(thumbCap);

    this.chains.thumb = { basePivot: thumbBase, midPivot: thumbMid, tipPivot: thumbTip };
  }

  public applyJoints(joints: HandJoints) {
    const s = this.sideSign;
    (['index', 'middle', 'ring', 'pinky'] as FingerName[]).forEach((name) => {
      const c = this.chains[name];
      const j = joints[name];
      if (!c || !j) return;
      c.basePivot.rotation.set(j.baseFlex * DEG2RAD, 0, s * j.baseSpread * DEG2RAD);
      c.midPivot.rotation.set(j.midFlex * DEG2RAD, 0, 0);
      c.tipPivot.rotation.set(j.tipFlex * DEG2RAD, 0, 0);
    });

    const tc = this.chains.thumb;
    const tj = joints.thumb;
    if (tc && tj) {
      tc.basePivot.rotation.set(tj.baseFlex * DEG2RAD, -s * tj.baseFlex * 0.35 * DEG2RAD, s * tj.baseSpread * DEG2RAD);
      tc.midPivot.rotation.set(tj.midFlex * DEG2RAD, 0, 0);
      tc.tipPivot.rotation.set(tj.tipFlex * DEG2RAD, 0, 0);
    }
  }
}

export class HandsSceneRig {
  public readonly group = new THREE.Group();
  public readonly material: THREE.MeshStandardMaterial;
  private leftHand: SingleHandRig;
  private rightHand: SingleHandRig;
  private lastStyle: HandStyle = 'realistic';
  private lastBoniness = 30;

  constructor() {
    this.material = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f1c7a8'),
      roughness: 0.62,
      metalness: 0.02,
    });
    this.leftHand = new SingleHandRig('left', this.material);
    this.rightHand = new SingleHandRig('right', this.material);
    this.group.add(this.leftHand.root, this.rightHand.root);
    // Elevate to center nicely at camera target y ~ 1.05
    this.group.position.set(0, 0.92, 0);
    this.group.scale.setScalar(1.85);
  }

  public update(state: HandState) {
    this.material.color.set(state.skinColor);

    if (state.style !== this.lastStyle || Math.abs(state.boniness - this.lastBoniness) > 0.5) {
      this.leftHand.rebuildGeometry(state.style, state.boniness);
      this.rightHand.rebuildGeometry(state.style, state.boniness);
      this.lastStyle = state.style;
      this.lastBoniness = state.boniness;
    }

    if (state.count === 'both') {
      this.leftHand.root.visible = true;
      this.rightHand.root.visible = true;
      this.leftHand.root.position.set(-0.18, 0, 0);
      this.rightHand.root.position.set(0.18, 0, 0);
    } else {
      const showRight = state.activeSide === 'right';
      this.rightHand.root.visible = showRight;
      this.leftHand.root.visible = !showRight;
      this.rightHand.root.position.set(0, 0, 0);
      this.leftHand.root.position.set(0, 0, 0);
    }

    this.leftHand.applyJoints(state.leftJoints);
    this.rightHand.applyJoints(state.rightJoints);
  }
}
