import * as THREE from 'three';
import { ArmPose, BodyPose, LegPose } from '../types/simulator';

export type ColliderType = 'sphere' | 'capsule' | 'ellipsoid';

export interface BodyCollider {
  type: ColliderType;
  /** Center (sphere/ellipsoid) or point A (capsule) in world space */
  a: THREE.Vector3;
  /** Point B (capsule) in world space */
  b?: THREE.Vector3;
  /** Radius (sphere/capsule) or radii (ellipsoid) */
  r: number;
  radii?: THREE.Vector3;
  /** Orientation quaternion for ellipsoid */
  quat?: THREE.Quaternion;
  invQuat?: THREE.Quaternion;
  /** Optional tag for garment-specific collider filtering */
  tag: string;
}

export interface RigLandmarks {
  pelvis: THREE.Vector3;
  pelvisQuat: THREE.Quaternion;
  waist: THREE.Vector3;
  chest: THREE.Vector3;
  torsoQuat: THREE.Quaternion;
  neckBase: THREE.Vector3;
  neckTop: THREE.Vector3;
  head: THREE.Vector3;
  leftClavicleMid: THREE.Vector3;
  rightClavicleMid: THREE.Vector3;
  leftShoulder: THREE.Vector3;
  rightShoulder: THREE.Vector3;
  leftUpperArmQuat: THREE.Quaternion;
  rightUpperArmQuat: THREE.Quaternion;
  leftElbow: THREE.Vector3;
  rightElbow: THREE.Vector3;
  leftForearmQuat: THREE.Quaternion;
  rightForearmQuat: THREE.Quaternion;
  leftWrist: THREE.Vector3;
  rightWrist: THREE.Vector3;
  leftHip: THREE.Vector3;
  rightHip: THREE.Vector3;
  leftKnee: THREE.Vector3;
  rightKnee: THREE.Vector3;
  leftAnkle: THREE.Vector3;
  rightAnkle: THREE.Vector3;
  leftThighQuat: THREE.Quaternion;
  rightThighQuat: THREE.Quaternion;
  shoulderHalfWidth: number;
  chestRadiusX: number;
  chestRadiusZ: number;
  waistRadiusX: number;
  waistRadiusZ: number;
  hipRadiusX: number;
  hipRadiusZ: number;
}

export interface JointHandleInfo {
  id:
    | 'leftShoulderPos'
    | 'rightShoulderPos'
    | 'leftElbow'
    | 'rightElbow'
    | 'leftWrist'
    | 'rightWrist'
    | 'chest';
  mesh: THREE.Mesh;
}

const DEG2RAD = Math.PI / 180;

function createLimbGeometry(rTop: number, rBot: number, length: number, radialSegs = 20): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, length, radialSegs, 6);
  geo.translate(0, -length / 2, 0);
  return geo;
}

export class MannequinRig {
  public readonly root = new THREE.Group();
  public readonly mannequinGroup = new THREE.Group();
  public readonly gizmoGroup = new THREE.Group();
  public readonly plinthGroup = new THREE.Group();
  public readonly material: THREE.MeshStandardMaterial;
  public readonly jointHandles: JointHandleInfo[] = [];

  // Hierarchy pivots
  private pelvisPivot = new THREE.Group();
  private torsoPivot = new THREE.Group();
  private neckPivot = new THREE.Group();

  private leftShoulderPivot = new THREE.Group();
  private leftUpperArmPivot = new THREE.Group();
  private leftElbowPivot = new THREE.Group();
  private leftWristMarker = new THREE.Object3D();

  private rightShoulderPivot = new THREE.Group();
  private rightUpperArmPivot = new THREE.Group();
  private rightElbowPivot = new THREE.Group();
  private rightWristMarker = new THREE.Object3D();

  private leftHipPivot = new THREE.Group();
  private leftKneePivot = new THREE.Group();
  private leftAnklePivot = new THREE.Group();

  private rightHipPivot = new THREE.Group();
  private rightKneePivot = new THREE.Group();
  private rightAnklePivot = new THREE.Group();

  // Dynamic meshes that stretch/reorient with clavicle position
  private leftClavicleMesh!: THREE.Mesh;
  private rightClavicleMesh!: THREE.Mesh;
  private leftTrapMesh!: THREE.Mesh;
  private rightTrapMesh!: THREE.Mesh;
  private chestMesh!: THREE.Mesh;
  private waistMesh!: THREE.Mesh;
  private pelvisMesh!: THREE.Mesh;
  private bustLeft!: THREE.Mesh;
  private bustRight!: THREE.Mesh;

  // Gizmo lines and handles
  private boneLines!: THREE.LineSegments;
  private handleMeshes: Record<string, THREE.Mesh> = {};
  private ringMeshes: THREE.Line[] = [];

  public landmarks!: RigLandmarks;
  private colliders: BodyCollider[] = [];

  // Dimensions (meters)
  private readonly upperArmLen = 0.285;
  private readonly forearmLen = 0.255;
  private readonly thighLen = 0.40;
  private readonly shinLen = 0.39;

  private currentCut: 'womens' | 'mens' = 'womens';

  constructor() {
    this.material = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#c8c5bf'),
      roughness: 0.78,
      metalness: 0.02,
    });

    this.root.add(this.mannequinGroup);
    this.root.add(this.plinthGroup);
    this.root.add(this.gizmoGroup);
    this.gizmoGroup.visible = false;

    this.buildPlinth();
    this.buildBodyHierarchy();
    this.buildGizmos();
  }

  private buildPlinth() {
    const plinthMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#dfddd8'),
      roughness: 0.88,
      metalness: 0.0,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.49, 0.036, 48), plinthMat);
    base.position.y = -0.018;
    base.receiveShadow = true;
    this.plinthGroup.add(base);
  }

  private buildBodyHierarchy() {
    const mat = this.material;

    // Pelvis at y = 0.89
    this.pelvisPivot.position.set(0, 0.89, 0);
    this.mannequinGroup.add(this.pelvisPivot);

    // Sculpted Pelvis
    this.pelvisMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), mat);
    this.pelvisMesh.scale.set(0.152, 0.115, 0.105);
    this.pelvisMesh.position.set(0, -0.01, 0);
    this.pelvisMesh.castShadow = true;
    this.pelvisMesh.receiveShadow = true;
    this.pelvisPivot.add(this.pelvisMesh);

    // Torso pivot at waist (y + 0.12 from pelvis -> y = 1.01)
    this.torsoPivot.position.set(0, 0.12, 0);
    this.pelvisPivot.add(this.torsoPivot);

    // Waist / Abdomen
    this.waistMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.124, 0.21, 24), mat);
    this.waistMesh.scale.set(1, 1, 0.74);
    this.waistMesh.position.set(0, 0.075, 0);
    this.waistMesh.castShadow = true;
    this.waistMesh.receiveShadow = true;
    this.torsoPivot.add(this.waistMesh);

    // Ribcage / Upper Chest
    this.chestMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 22), mat);
    this.chestMesh.scale.set(0.148, 0.165, 0.106);
    this.chestMesh.position.set(0, 0.255, 0.004);
    this.chestMesh.castShadow = true;
    this.chestMesh.receiveShadow = true;
    this.torsoPivot.add(this.chestMesh);

    // Subtle anatomical bust volume (integrated cleanly inside chest collider bounds)
    this.bustLeft = new THREE.Mesh(new THREE.SphereGeometry(0.050, 18, 14), mat);
    this.bustLeft.position.set(0.056, 0.235, 0.052);
    this.bustLeft.scale.set(1.0, 0.9, 0.72);
    this.torsoPivot.add(this.bustLeft);

    this.bustRight = new THREE.Mesh(new THREE.SphereGeometry(0.050, 18, 14), mat);
    this.bustRight.position.set(-0.056, 0.235, 0.052);
    this.bustRight.scale.set(1.0, 0.9, 0.72);
    this.torsoPivot.add(this.bustRight);

    // Dynamic Clavicle & Trapezius bridges (connect sternum/neck to movable shoulder sockets!)
    const clavGeo = new THREE.CapsuleGeometry(0.026, 1, 8, 16);
    clavGeo.rotateZ(Math.PI / 2); // aligned along X
    this.leftClavicleMesh = new THREE.Mesh(clavGeo, mat);
    this.rightClavicleMesh = new THREE.Mesh(clavGeo, mat);
    this.leftClavicleMesh.castShadow = true;
    this.rightClavicleMesh.castShadow = true;
    this.torsoPivot.add(this.leftClavicleMesh, this.rightClavicleMesh);

    const trapGeo = new THREE.CapsuleGeometry(0.024, 1, 8, 14);
    trapGeo.rotateZ(Math.PI / 2);
    this.leftTrapMesh = new THREE.Mesh(trapGeo, mat);
    this.rightTrapMesh = new THREE.Mesh(trapGeo, mat);
    this.torsoPivot.add(this.leftTrapMesh, this.rightTrapMesh);

    // Neck & Head (sculptural artist studio egg-head)
    this.neckPivot.position.set(0, 0.39, -0.005);
    this.torsoPivot.add(this.neckPivot);

    const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.11, 20), mat);
    neckMesh.position.set(0, 0.045, 0);
    neckMesh.castShadow = true;
    this.neckPivot.add(neckMesh);

    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 22), mat);
    headMesh.scale.set(0.075, 0.105, 0.086);
    headMesh.position.set(0, 0.185, 0.008);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;
    this.neckPivot.add(headMesh);

    // Build Left & Right Arms (Attached to Torso via movable Shoulder Position pivot!)
    this.buildArm(
      +1,
      this.leftShoulderPivot,
      this.leftUpperArmPivot,
      this.leftElbowPivot,
      this.leftWristMarker,
    );
    this.buildArm(
      -1,
      this.rightShoulderPivot,
      this.rightUpperArmPivot,
      this.rightElbowPivot,
      this.rightWristMarker,
    );

    // Build Left & Right Legs
    this.buildLeg(+1, this.leftHipPivot, this.leftKneePivot, this.leftAnklePivot);
    this.buildLeg(-1, this.rightHipPivot, this.rightKneePivot, this.rightAnklePivot);
  }

  private buildArm(
    side: 1 | -1,
    shoulderPosPivot: THREE.Group,
    upperArmPivot: THREE.Group,
    elbowPivot: THREE.Group,
    wristMarker: THREE.Object3D,
  ) {
    const mat = this.material;
    shoulderPosPivot.position.set(side * 0.175, 0.355, -0.008);
    this.torsoPivot.add(shoulderPosPivot);

    // Deltoid shoulder ball (moves with shoulder position!)
    const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.045, 20, 16), mat);
    deltoid.scale.set(0.95, 0.96, 0.95);
    deltoid.castShadow = true;
    deltoid.receiveShadow = true;
    shoulderPosPivot.add(deltoid);

    shoulderPosPivot.add(upperArmPivot);

    const upperArm = new THREE.Mesh(createLimbGeometry(0.044, 0.034, this.upperArmLen), mat);
    upperArm.castShadow = true;
    upperArm.receiveShadow = true;
    upperArmPivot.add(upperArm);

    elbowPivot.position.set(0, -this.upperArmLen, 0);
    upperArmPivot.add(elbowPivot);

    const elbowBall = new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 12), mat);
    elbowPivot.add(elbowBall);

    const forearm = new THREE.Mesh(createLimbGeometry(0.034, 0.023, this.forearmLen), mat);
    forearm.castShadow = true;
    forearm.receiveShadow = true;
    elbowPivot.add(forearm);

    wristMarker.position.set(0, -this.forearmLen, 0);
    elbowPivot.add(wristMarker);

    // Stylized sculpted hand
    const hand = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat);
    hand.scale.set(0.022, 0.068, 0.036);
    hand.position.set(0, -0.062, 0.006);
    hand.castShadow = true;
    wristMarker.add(hand);
  }

  private buildLeg(
    side: 1 | -1,
    hipPivot: THREE.Group,
    kneePivot: THREE.Group,
    anklePivot: THREE.Group,
  ) {
    const mat = this.material;
    hipPivot.position.set(side * 0.095, -0.03, 0);
    this.pelvisPivot.add(hipPivot);

    const hipBall = new THREE.Mesh(new THREE.SphereGeometry(0.066, 18, 14), mat);
    hipPivot.add(hipBall);

    const thigh = new THREE.Mesh(createLimbGeometry(0.072, 0.050, this.thighLen), mat);
    thigh.castShadow = true;
    thigh.receiveShadow = true;
    hipPivot.add(thigh);

    kneePivot.position.set(0, -this.thighLen, 0);
    hipPivot.add(kneePivot);

    const kneeBall = new THREE.Mesh(new THREE.SphereGeometry(0.047, 16, 12), mat);
    kneePivot.add(kneeBall);

    const shin = new THREE.Mesh(createLimbGeometry(0.048, 0.031, this.shinLen), mat);
    shin.castShadow = true;
    shin.receiveShadow = true;
    kneePivot.add(shin);

    anklePivot.position.set(0, -this.shinLen, 0);
    kneePivot.add(anklePivot);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.042, 0.175), mat);
    foot.position.set(0, -0.035, 0.045);
    foot.castShadow = true;
    foot.receiveShadow = true;
    anklePivot.add(foot);
  }

  private buildGizmos() {
    // Skeleton bone lines (10 segments = 20 vertices)
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      depthTest: false,
      transparent: true,
      opacity: 0.9,
    });
    this.boneLines = new THREE.LineSegments(lineGeo, lineMat);
    this.boneLines.renderOrder = 999;
    this.gizmoGroup.add(this.boneLines);

    const makeHandle = (
      id: JointHandleInfo['id'],
      color: number,
      isDiamond: boolean,
      size: number,
    ) => {
      const geo = isDiamond
        ? new THREE.OctahedronGeometry(size, 0)
        : new THREE.SphereGeometry(size, 16, 12);
      const mat = new THREE.MeshBasicMaterial({
        color,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 1000;
      mesh.userData.handleId = id;
      this.gizmoGroup.add(mesh);
      this.handleMeshes[id] = mesh;
      this.jointHandles.push({ id, mesh });
    };

    // Amber diamonds for Shoulder Position (Clavicle elevation/protraction/width!)
    makeHandle('leftShoulderPos', 0xf59e0b, true, 0.034);
    makeHandle('rightShoulderPos', 0xf59e0b, true, 0.034);

    // Blue/Red/Teal handles for chest, elbows, wrists
    makeHandle('chest', 0x3b82f6, false, 0.024);
    makeHandle('leftElbow', 0x0ea5e9, false, 0.022);
    makeHandle('rightElbow', 0x0ea5e9, false, 0.022);
    makeHandle('leftWrist', 0xef4444, false, 0.022);
    makeHandle('rightWrist', 0xef4444, false, 0.022);

    // Shoulder elevation visual rings
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * 0.058, Math.sin(a) * 0.058, 0));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const ringMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      depthTest: false,
      transparent: true,
      opacity: 0.65,
    });
    const leftRing = new THREE.Line(ringGeo, ringMat);
    const rightRing = new THREE.Line(ringGeo, ringMat);
    leftRing.renderOrder = 998;
    rightRing.renderOrder = 998;
    this.ringMeshes.push(leftRing, rightRing);
    this.gizmoGroup.add(leftRing, rightRing);
  }

  public updatePose(pose: BodyPose, cut: 'womens' | 'mens' = 'womens') {
    this.currentCut = cut;
    const isMens = cut === 'mens';

    // Update proportions by cut
    const baseShoulderX = isMens ? 0.205 : 0.175;
    const baseShoulderY = isMens ? 0.368 : 0.352;
    const chestRX = isMens ? 0.168 : 0.146;
    const chestRZ = isMens ? 0.114 : 0.104;
    const waistRX = isMens ? 0.132 : 0.108;
    const waistRZ = isMens ? 0.098 : 0.084;
    const hipRX = isMens ? 0.154 : 0.158;
    const hipRZ = isMens ? 0.106 : 0.112;

    this.chestMesh.scale.set(chestRX, 0.165, chestRZ);
    this.waistMesh.scale.set(waistRX / 0.118, 1, waistRZ / 0.118);
    this.pelvisMesh.scale.set(hipRX, 0.115, hipRZ);
    this.bustLeft.visible = !isMens;
    this.bustRight.visible = !isMens;

    // Pelvis transform
    this.pelvisPivot.position.set(
      pose.pelvis.sideBend * 0.002,
      0.89 + pose.pelvis.heightOffset * 0.01,
      0,
    );
    this.pelvisPivot.rotation.set(
      pose.pelvis.bend * DEG2RAD,
      0,
      pose.pelvis.sideBend * DEG2RAD * 0.5,
    );

    // Torso transform
    this.torsoPivot.rotation.set(
      pose.torso.bend * DEG2RAD,
      pose.torso.twist * DEG2RAD,
      -pose.torso.sideBend * DEG2RAD,
    );

    // Counter-balance head subtly so mannequin stays poised
    this.neckPivot.rotation.set(
      -pose.torso.bend * DEG2RAD * 0.35,
      -pose.torso.twist * DEG2RAD * 0.25,
      pose.torso.sideBend * DEG2RAD * 0.35,
    );

    // Apply Left & Right Arm + SHOULDER POSITION (clavicle offset!)
    this.applyArmPose(
      +1,
      pose.leftArm,
      baseShoulderX,
      baseShoulderY,
      this.leftShoulderPivot,
      this.leftUpperArmPivot,
      this.leftElbowPivot,
      this.leftClavicleMesh,
      this.leftTrapMesh,
    );
    this.applyArmPose(
      -1,
      pose.rightArm,
      baseShoulderX,
      baseShoulderY,
      this.rightShoulderPivot,
      this.rightUpperArmPivot,
      this.rightElbowPivot,
      this.rightClavicleMesh,
      this.rightTrapMesh,
    );

    // Apply Left & Right Legs
    this.applyLegPose(+1, pose.leftLeg, this.leftHipPivot, this.leftKneePivot, this.leftAnklePivot);
    this.applyLegPose(-1, pose.rightLeg, this.rightHipPivot, this.rightKneePivot, this.rightAnklePivot);

    // Force matrix update
    this.root.updateMatrixWorld(true);

    // Recompute landmarks, colliders, and gizmos
    this.computeLandmarks(chestRX, chestRZ, waistRX, waistRZ, hipRX, hipRZ, baseShoulderX);
    this.rebuildColliders();
    this.updateGizmos();
  }

  private applyArmPose(
    side: 1 | -1,
    arm: ArmPose,
    baseShoulderX: number,
    baseShoulderY: number,
    shoulderPivot: THREE.Group,
    upperArmPivot: THREE.Group,
    elbowPivot: THREE.Group,
    clavicleMesh: THREE.Mesh,
    trapMesh: THREE.Mesh,
  ) {
    const elevM = arm.shoulderPos.elevation * 0.01;
    const protM = arm.shoulderPos.protraction * 0.01;
    const widthM = arm.shoulderPos.width * 0.01;

    // Slight natural lateral compression when shrugging high or protracting deeply
    const sx = side * (baseShoulderX + widthM - Math.abs(protM) * 0.14);
    const sy = baseShoulderY + elevM;
    const sz = -0.008 + protM;

    shoulderPivot.position.set(sx, sy, sz);

    // Stretch and aim clavicle mesh from sternum notch to shoulder joint
    const sternum = new THREE.Vector3(side * 0.025, 0.352, 0.036);
    const target = new THREE.Vector3(sx, sy, sz);
    this.orientBridgeMesh(clavicleMesh, sternum, target, 0.024);

    // Trapezius slope from neck side to shoulder top (kept neatly below collar rim)
    const neckSide = new THREE.Vector3(side * 0.038, 0.398, -0.010);
    const shoulderTop = new THREE.Vector3(sx * 0.88, sy + 0.012, sz - 0.008);
    this.orientBridgeMesh(trapMesh, neckSide, shoulderTop, 0.024);

    // Shoulder rotation (Euler ZXY-like natural anatomical order)
    // Raise front: rotate X negative (lifts arm forward from -Y toward +Z)
    // Raise side: rotate Z (left side +1: positive Z lifts arm out to +X; right side -1: negative Z lifts arm out to -X)
    // Inward turn: rotate Y
    upperArmPivot.rotation.order = 'ZXY';
    upperArmPivot.rotation.set(
      -arm.shoulderRaiseFront * DEG2RAD,
      -side * arm.shoulderInwardTurn * DEG2RAD,
      side * arm.shoulderRaiseSide * DEG2RAD,
    );

    // Elbow flexion (rotates forward around -X) & forearm pronation (around Y)
    elbowPivot.rotation.order = 'XYZ';
    elbowPivot.rotation.set(
      -arm.elbowBend * DEG2RAD,
      -side * arm.elbowPronation * DEG2RAD,
      0,
    );
  }

  private orientBridgeMesh(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3, radius: number) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = Math.max(0.03, dir.length());
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    const xAxis = new THREE.Vector3(1, 0, 0);
    mesh.quaternion.setFromUnitVectors(xAxis, dir.normalize());
    // CapsuleGeometry(r, 1) has total height ~ 1 + 2*r; scale X to span len
    mesh.scale.set(len * 0.85, radius / 0.032, radius / 0.032);
  }

  private applyLegPose(
    side: 1 | -1,
    leg: LegPose,
    hipPivot: THREE.Group,
    kneePivot: THREE.Group,
    anklePivot: THREE.Group,
  ) {
    hipPivot.rotation.order = 'ZXY';
    hipPivot.rotation.set(
      -leg.hipRaiseFront * DEG2RAD,
      -side * leg.hipInwardTurn * DEG2RAD,
      side * leg.hipRaiseSide * DEG2RAD,
    );
    kneePivot.rotation.set(leg.kneeBend * DEG2RAD, 0, 0);
    anklePivot.rotation.set(leg.ankleTilt * DEG2RAD, 0, 0);
  }

  private getWorldPos(obj: THREE.Object3D, localOffset?: THREE.Vector3): THREE.Vector3 {
    const v = localOffset ? localOffset.clone() : new THREE.Vector3();
    return obj.localToWorld(v);
  }

  private getWorldQuat(obj: THREE.Object3D): THREE.Quaternion {
    const q = new THREE.Quaternion();
    obj.getWorldQuaternion(q);
    return q;
  }

  private computeLandmarks(
    chestRX: number,
    chestRZ: number,
    waistRX: number,
    waistRZ: number,
    hipRX: number,
    hipRZ: number,
    baseShoulderX: number,
  ) {
    const neckBase = this.getWorldPos(this.torsoPivot, new THREE.Vector3(0, 0.39, 0));
    const leftShoulder = this.getWorldPos(this.leftShoulderPivot);
    const rightShoulder = this.getWorldPos(this.rightShoulderPivot);

    this.landmarks = {
      pelvis: this.getWorldPos(this.pelvisPivot),
      pelvisQuat: this.getWorldQuat(this.pelvisPivot),
      waist: this.getWorldPos(this.torsoPivot, new THREE.Vector3(0, 0.06, 0)),
      chest: this.getWorldPos(this.torsoPivot, new THREE.Vector3(0, 0.255, 0)),
      torsoQuat: this.getWorldQuat(this.torsoPivot),
      neckBase,
      neckTop: this.getWorldPos(this.neckPivot, new THREE.Vector3(0, 0.095, 0)),
      head: this.getWorldPos(this.neckPivot, new THREE.Vector3(0, 0.185, 0.012)),
      leftClavicleMid: neckBase.clone().lerp(leftShoulder, 0.52),
      rightClavicleMid: neckBase.clone().lerp(rightShoulder, 0.52),
      leftShoulder,
      rightShoulder,
      leftUpperArmQuat: this.getWorldQuat(this.leftUpperArmPivot),
      rightUpperArmQuat: this.getWorldQuat(this.rightUpperArmPivot),
      leftElbow: this.getWorldPos(this.leftElbowPivot),
      rightElbow: this.getWorldPos(this.rightElbowPivot),
      leftForearmQuat: this.getWorldQuat(this.leftElbowPivot),
      rightForearmQuat: this.getWorldQuat(this.rightElbowPivot),
      leftWrist: this.getWorldPos(this.leftWristMarker),
      rightWrist: this.getWorldPos(this.rightWristMarker),
      leftHip: this.getWorldPos(this.leftHipPivot),
      rightHip: this.getWorldPos(this.rightHipPivot),
      leftKnee: this.getWorldPos(this.leftKneePivot),
      rightKnee: this.getWorldPos(this.rightKneePivot),
      leftAnkle: this.getWorldPos(this.leftAnklePivot),
      rightAnkle: this.getWorldPos(this.rightAnklePivot),
      leftThighQuat: this.getWorldQuat(this.leftHipPivot),
      rightThighQuat: this.getWorldQuat(this.rightHipPivot),
      shoulderHalfWidth: baseShoulderX,
      chestRadiusX: chestRX,
      chestRadiusZ: chestRZ,
      waistRadiusX: waistRX,
      waistRadiusZ: waistRZ,
      hipRadiusX: hipRX,
      hipRadiusZ: hipRZ,
    };
  }

  private rebuildColliders() {
    const L = this.landmarks;
    const list: BodyCollider[] = [];

    const addEllipsoid = (
      center: THREE.Vector3,
      rx: number,
      ry: number,
      rz: number,
      quat: THREE.Quaternion,
      tag: string,
    ) => {
      list.push({
        type: 'ellipsoid',
        a: center.clone(),
        r: Math.max(rx, ry, rz),
        radii: new THREE.Vector3(rx, ry, rz),
        quat: quat.clone(),
        invQuat: quat.clone().invert(),
        tag,
      });
    };

    const addCapsule = (a: THREE.Vector3, b: THREE.Vector3, r: number, tag: string) => {
      list.push({ type: 'capsule', a: a.clone(), b: b.clone(), r, tag });
    };

    const addSphere = (a: THREE.Vector3, r: number, tag: string) => {
      list.push({ type: 'sphere', a: a.clone(), r, tag });
    };

    // Torso, Waist, Pelvis, Neck, Head (generous margin so cloth never clips visible mannequin)
    addEllipsoid(L.chest, L.chestRadiusX + 0.016, 0.172, L.chestRadiusZ + 0.018, L.torsoQuat, 'torso');
    addEllipsoid(L.waist, L.waistRadiusX + 0.014, 0.118, L.waistRadiusZ + 0.016, L.torsoQuat, 'waist');
    addEllipsoid(L.pelvis, L.hipRadiusX + 0.015, 0.128, L.hipRadiusZ + 0.018, L.pelvisQuat, 'pelvis');
    addCapsule(L.neckBase, L.neckTop, 0.052, 'neck');
    addSphere(L.head, 0.095, 'head');

    // Movable Shoulders & Clavicles (reacts directly to Shoulder Position!)
    addSphere(L.leftShoulder, 0.056, 'leftShoulder');
    addSphere(L.rightShoulder, 0.056, 'rightShoulder');
    addCapsule(L.neckBase, L.leftShoulder, 0.036, 'leftClavicle');
    addCapsule(L.neckBase, L.rightShoulder, 0.036, 'rightClavicle');

    // Arms
    addCapsule(L.leftShoulder, L.leftElbow, 0.046, 'leftUpperArm');
    addCapsule(L.rightShoulder, L.rightElbow, 0.046, 'rightUpperArm');
    addCapsule(L.leftElbow, L.leftWrist, 0.034, 'leftForearm');
    addCapsule(L.rightElbow, L.rightWrist, 0.034, 'rightForearm');

    // Legs
    addCapsule(L.leftHip, L.leftKnee, 0.070, 'leftThigh');
    addCapsule(L.rightHip, L.rightKnee, 0.070, 'rightThigh');
    addCapsule(L.leftKnee, L.leftAnkle, 0.048, 'leftShin');
    addCapsule(L.rightKnee, L.rightAnkle, 0.048, 'rightShin');

    this.colliders = list;
  }

  public getColliders(): BodyCollider[] {
    return this.colliders;
  }

  private updateGizmos() {
    const L = this.landmarks;
    const posAttr = this.boneLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pts: THREE.Vector3[] = [
      L.pelvis, L.waist,
      L.waist, L.chest,
      L.chest, L.neckBase,
      L.neckBase, L.leftShoulder,
      L.neckBase, L.rightShoulder,
      L.leftShoulder, L.leftElbow,
      L.leftElbow, L.leftWrist,
      L.rightShoulder, L.rightElbow,
      L.rightElbow, L.rightWrist,
      L.pelvis, L.leftHip,
      L.leftHip, L.leftKnee,
      L.pelvis, L.rightHip,
    ];
    for (let i = 0; i < pts.length; i++) {
      posAttr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
    }
    posAttr.needsUpdate = true;

    this.handleMeshes.leftShoulderPos.position.copy(L.leftShoulder);
    this.handleMeshes.rightShoulderPos.position.copy(L.rightShoulder);
    this.handleMeshes.chest.position.copy(L.chest);
    this.handleMeshes.leftElbow.position.copy(L.leftElbow);
    this.handleMeshes.rightElbow.position.copy(L.rightElbow);
    this.handleMeshes.leftWrist.position.copy(L.leftWrist);
    this.handleMeshes.rightWrist.position.copy(L.rightWrist);

    this.ringMeshes[0].position.copy(L.leftShoulder);
    this.ringMeshes[1].position.copy(L.rightShoulder);
  }
}
