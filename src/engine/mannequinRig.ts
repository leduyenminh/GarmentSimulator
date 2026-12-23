import * as THREE from 'three';
import { ArmPose, BodyPose, LegPose } from '../types/simulator';
import { createSculptedHuman, SculptedHumanParts } from './humanBodyMesh';
import { BodyCollider, ColliderType, SkinnedBodyCollider } from './bodyCollider';

export type { BodyCollider, ColliderType };
export { SkinnedBodyCollider };

export interface RigLandmarks {
  cut: 'womens' | 'mens';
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
  leftShinQuat: THREE.Quaternion;
  rightShinQuat: THREE.Quaternion;
  shoulderHalfWidth: number;
  chestRadiusX: number;
  chestRadiusZ: number;
  waistRadiusX: number;
  waistRadiusZ: number;
  hipRadiusX: number;
  hipRadiusZ: number;
}

export type JointGizmoId =
  | 'leftShoulderPos'
  | 'rightShoulderPos'
  | 'chest'
  | 'leftElbow'
  | 'rightElbow'
  | 'leftWrist'
  | 'rightWrist'
  | 'leftKnee'
  | 'rightKnee';

export type GizmoWidgetType =
  | 'dot'
  | 'arcBend'
  | 'arcTwist'
  | 'axisY'
  | 'axisX'
  | 'axisZ';

export interface GizmoPickable {
  jointId: JointGizmoId;
  widgetType: GizmoWidgetType;
  hitMesh: THREE.Mesh;
}

const DEG2RAD = Math.PI / 180;

export class MannequinRig {
  public readonly root = new THREE.Group();
  public readonly mannequinGroup = new THREE.Group();
  public readonly gizmoGroup = new THREE.Group();
  public readonly plinthGroup = new THREE.Group();
  public readonly material: THREE.MeshStandardMaterial;

  // Pickable gizmo hit meshes (dots + active arcs/axes)
  public readonly pickables: GizmoPickable[] = [];

  private humanParts!: SculptedHumanParts;
  private currentCut: 'womens' | 'mens' = 'womens';
  private leftWristMarker = new THREE.Object3D();
  private rightWristMarker = new THREE.Object3D();
  private leftAnkleMarker = new THREE.Object3D();
  private rightAnkleMarker = new THREE.Object3D();

  // Gizmo visuals
  private boneLinesFront!: THREE.LineSegments;
  private boneLinesBack!: THREE.LineSegments;
  private dotVisuals: Record<JointGizmoId, { group: THREE.Group; core: THREE.Mesh; ring: THREE.Mesh; hit: THREE.Mesh }> =
    {} as Record<JointGizmoId, { group: THREE.Group; core: THREE.Mesh; ring: THREE.Mesh; hit: THREE.Mesh }>;

  // Selected joint interactive arc / axis manipulator group
  private activeManipulatorGroup = new THREE.Group();
  private bendArcGroup = new THREE.Group();
  private twistRingGroup = new THREE.Group();
  private shoulderAxisGroup = new THREE.Group();
  private bendArcHit!: THREE.Mesh;
  private twistRingHit!: THREE.Mesh;
  private axisYHit!: THREE.Mesh;
  private axisXHit!: THREE.Mesh;
  private axisZHit!: THREE.Mesh;

  public selectedJoint: JointGizmoId = 'leftShoulderPos';
  public hoveredJoint: JointGizmoId | null = null;

  public landmarks!: RigLandmarks;
  public surfaceCollider!: SkinnedBodyCollider;
  private colliders: BodyCollider[] = [];
  private surfaceNeedsSnap = true;

  // Dimensions (meters)
  public readonly upperArmLen = 0.285;
  public readonly forearmLen = 0.255;
  public readonly thighLen = 0.40;
  public readonly shinLen = 0.39;

  constructor() {
    // Realistic warm artist studio clay/human tone (smooth matte organic shading)
    this.material = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#d8cfc6'),
      roughness: 0.68,
      metalness: 0.01,
    });

    this.root.add(this.mannequinGroup);
    this.root.add(this.plinthGroup);
    this.root.add(this.gizmoGroup);
    this.gizmoGroup.visible = false;

    this.buildPlinth();
    this.buildHumanMesh('womens');
    this.buildGizmos();
  }

  private buildPlinth() {
    const plinthMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#e3e0da'),
      roughness: 0.9,
      metalness: 0.0,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.49, 0.032, 56), plinthMat);
    base.position.y = -0.016;
    base.receiveShadow = true;
    this.plinthGroup.add(base);
  }

  private buildHumanMesh(cut: 'womens' | 'mens') {
    // Dispose old meshes if switching cut
    while (this.mannequinGroup.children.length > 0) {
      const child = this.mannequinGroup.children[0];
      this.mannequinGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
    }

    this.currentCut = cut;
    this.humanParts = createSculptedHuman(
      cut,
      this.material,
      this.upperArmLen,
      this.forearmLen,
      this.thighLen,
      this.shinLen,
    );
    this.surfaceCollider = new SkinnedBodyCollider(this.humanParts.collisionProxy);
    this.surfaceNeedsSnap = true;

    // Attach end-effector markers to distal bones
    this.leftWristMarker.position.set(0, -this.forearmLen, 0);
    this.rightWristMarker.position.set(0, -this.forearmLen, 0);
    this.leftAnkleMarker.position.set(0, -this.shinLen, 0);
    this.rightAnkleMarker.position.set(0, -this.shinLen, 0);

    this.humanParts.bones.leftForearm.add(this.leftWristMarker);
    this.humanParts.bones.rightForearm.add(this.rightWristMarker);
    this.humanParts.bones.leftShin.add(this.leftAnkleMarker);
    this.humanParts.bones.rightShin.add(this.rightAnkleMarker);

    this.mannequinGroup.add(
      this.humanParts.trunkMesh,
      this.humanParts.leftArmMesh,
      this.humanParts.rightArmMesh,
      this.humanParts.leftLegMesh,
      this.humanParts.rightLegMesh,
    );
  }

  private buildGizmos() {
    // Bone skeleton lines: solid front pass + subtle dashed behind-body pass (HandRef style!)
    const posBuf = new Float32Array(28 * 3);
    const geoFront = new THREE.BufferGeometry();
    geoFront.setAttribute('position', new THREE.BufferAttribute(posBuf, 3));

    const matFront = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.92,
      depthTest: true,
    });
    this.boneLinesFront = new THREE.LineSegments(geoFront, matFront);
    this.boneLinesFront.renderOrder = 996;

    const geoBack = new THREE.BufferGeometry();
    geoBack.setAttribute('position', new THREE.BufferAttribute(posBuf, 3));
    const matBack = new THREE.LineDashedMaterial({
      color: 0x3b82f6,
      dashSize: 0.02,
      gapSize: 0.015,
      transparent: true,
      opacity: 0.42,
      depthTest: false,
    });
    this.boneLinesBack = new THREE.LineSegments(geoBack, matBack);
    this.boneLinesBack.renderOrder = 995;

    this.gizmoGroup.add(this.boneLinesBack, this.boneLinesFront);

    // Joint Dots with generous invisible hit spheres (radius = 0.058m) so grabbing never misses!
    const jointDefs: Array<{ id: JointGizmoId; color: number; isShoulderPos?: boolean }> = [
      { id: 'leftShoulderPos', color: 0xf59e0b, isShoulderPos: true },
      { id: 'rightShoulderPos', color: 0xf59e0b, isShoulderPos: true },
      { id: 'chest', color: 0x2563eb },
      { id: 'leftElbow', color: 0x0284c7 },
      { id: 'rightElbow', color: 0x0284c7 },
      { id: 'leftWrist', color: 0xef4444 },
      { id: 'rightWrist', color: 0xef4444 },
      { id: 'leftKnee', color: 0x0284c7 },
      { id: 'rightKnee', color: 0x0284c7 },
    ];

    const invisibleHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    });

    for (const def of jointDefs) {
      const grp = new THREE.Group();

      const coreGeo = def.isShoulderPos
        ? new THREE.OctahedronGeometry(0.028, 0)
        : new THREE.SphereGeometry(0.020, 16, 12);
      const coreMat = new THREE.MeshBasicMaterial({
        color: def.color,
        depthTest: false,
        transparent: true,
        opacity: 0.96,
      });
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.renderOrder = 1002;
      grp.add(core);

      // Outer selection/hover halo ring
      const ringGeo = new THREE.RingGeometry(0.029, 0.038, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        depthTest: false,
        transparent: true,
        opacity: 0.9,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.renderOrder = 1001;
      ring.visible = false;
      grp.add(ring);

      // Generous invisible hit sphere (5.8cm radius!)
      const hit = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 10), invisibleHitMat);
      hit.renderOrder = 1003;
      hit.userData = { jointId: def.id, widgetType: 'dot' as GizmoWidgetType };
      grp.add(hit);

      this.gizmoGroup.add(grp);
      this.dotVisuals[def.id] = { group: grp, core, ring, hit };
      this.pickables.push({ jointId: def.id, widgetType: 'dot', hitMesh: hit });
    }

    // Active Selected Joint Manipulator (Red Bend Arc + Green Twist Ring + Shoulder Position Axis Arrows!)
    this.gizmoGroup.add(this.activeManipulatorGroup);

    // 1. Red Bend / Raise Arc (180-deg partial torus in YZ plane)
    const arcRadius = 0.135;
    const redArcVis = new THREE.Mesh(
      new THREE.TorusGeometry(arcRadius, 0.0045, 10, 40, Math.PI * 1.15),
      new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false, transparent: true, opacity: 0.92 }),
    );
    redArcVis.rotation.y = Math.PI / 2;
    redArcVis.rotation.x = -Math.PI * 0.57;
    redArcVis.renderOrder = 1000;
    this.bendArcGroup.add(redArcVis);

    this.bendArcHit = new THREE.Mesh(
      new THREE.TorusGeometry(arcRadius, 0.024, 8, 28, Math.PI * 1.15),
      invisibleHitMat,
    );
    this.bendArcHit.rotation.copy(redArcVis.rotation);
    this.bendArcHit.userData = { jointId: this.selectedJoint, widgetType: 'arcBend' as GizmoWidgetType };
    this.bendArcGroup.add(this.bendArcHit);

    // 2. Green Side / Swing / Twist Ring (XY plane)
    const greenRingVis = new THREE.Mesh(
      new THREE.TorusGeometry(arcRadius * 0.88, 0.0045, 10, 44),
      new THREE.MeshBasicMaterial({ color: 0x10b981, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    greenRingVis.renderOrder = 1000;
    this.twistRingGroup.add(greenRingVis);

    this.twistRingHit = new THREE.Mesh(
      new THREE.TorusGeometry(arcRadius * 0.88, 0.022, 8, 28),
      invisibleHitMat,
    );
    this.twistRingHit.userData = { jointId: this.selectedJoint, widgetType: 'arcTwist' as GizmoWidgetType };
    this.twistRingGroup.add(this.twistRingHit);

    this.activeManipulatorGroup.add(this.bendArcGroup, this.twistRingGroup);

    // 3. Dedicated Shoulder Position 3-Axis Arrows (Elevation Y, Width X, Protraction Z!)
    const makeAxisArrow = (dir: THREE.Vector3, color: number, widgetType: GizmoWidgetType) => {
      const grp = new THREE.Group();
      const len = 0.14;
      const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.94 });

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, len, 10), mat);
      shaft.position.y = len / 2;
      shaft.renderOrder = 1001;

      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.036, 12), mat);
      tip.position.y = len + 0.014;
      tip.renderOrder = 1001;

      const negTip = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.028, 12), mat);
      negTip.rotation.x = Math.PI;
      negTip.position.y = -0.055;
      negTip.renderOrder = 1001;

      const negShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.05, 8), mat);
      negShaft.position.y = -0.025;
      negShaft.renderOrder = 1001;

      const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, len + 0.09, 10), invisibleHitMat);
      hit.position.y = (len - 0.03) / 2;
      hit.userData = { jointId: this.selectedJoint, widgetType };

      grp.add(shaft, tip, negShaft, negTip, hit);
      grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      this.shoulderAxisGroup.add(grp);
      return hit;
    };

    this.axisYHit = makeAxisArrow(new THREE.Vector3(0, 1, 0), 0xf59e0b, 'axisY'); // Amber: Elevation (Shrug)
    this.axisXHit = makeAxisArrow(new THREE.Vector3(1, 0, 0), 0x14b8a6, 'axisX'); // Teal: Width
    this.axisZHit = makeAxisArrow(new THREE.Vector3(0, 0, 1), 0x8b5cf6, 'axisZ'); // Violet: Protraction

    this.activeManipulatorGroup.add(this.shoulderAxisGroup);

    this.pickables.push(
      { jointId: this.selectedJoint, widgetType: 'arcBend', hitMesh: this.bendArcHit },
      { jointId: this.selectedJoint, widgetType: 'arcTwist', hitMesh: this.twistRingHit },
      { jointId: this.selectedJoint, widgetType: 'axisY', hitMesh: this.axisYHit },
      { jointId: this.selectedJoint, widgetType: 'axisX', hitMesh: this.axisXHit },
      { jointId: this.selectedJoint, widgetType: 'axisZ', hitMesh: this.axisZHit },
    );
  }

  public setSelectedJoint(id: JointGizmoId) {
    this.selectedJoint = id;
    this.bendArcHit.userData.jointId = id;
    this.twistRingHit.userData.jointId = id;
    this.axisYHit.userData.jointId = id;
    this.axisXHit.userData.jointId = id;
    this.axisZHit.userData.jointId = id;
    this.updateGizmos();
  }

  public setHoveredJoint(id: JointGizmoId | null) {
    if (this.hoveredJoint === id) return;
    this.hoveredJoint = id;
    this.updateGizmoHighlights();
  }

  public orientGizmoRingsToCamera(camera: THREE.Camera) {
    for (const id of Object.keys(this.dotVisuals) as JointGizmoId[]) {
      this.dotVisuals[id].ring.quaternion.copy(camera.quaternion);
    }
  }

  public updatePose(pose: BodyPose, cut: 'womens' | 'mens' = 'womens') {
    if (cut !== this.currentCut) {
      this.buildHumanMesh(cut);
    }

    const isMens = cut === 'mens';
    const baseShoulderX = isMens ? 0.198 : 0.168;
    const baseShoulderY = isMens ? 1.368 : 1.352;
    const chestRX = isMens ? 0.168 : 0.145;
    const chestRZ = isMens ? 0.112 : 0.104;
    const waistRX = isMens ? 0.132 : 0.111;
    const waistRZ = isMens ? 0.095 : 0.083;
    const hipRX = isMens ? 0.154 : 0.162;
    const hipRZ = isMens ? 0.102 : 0.106;

    const B = this.humanParts.bones;

    // Pelvis transform
    B.pelvis.position.set(
      pose.pelvis.sideBend * 0.0022,
      0.89 + pose.pelvis.heightOffset * 0.01,
      0,
    );
    B.pelvis.rotation.set(
      pose.pelvis.bend * DEG2RAD,
      0,
      pose.pelvis.sideBend * DEG2RAD * 0.55,
    );

    // Split torso rotation cleanly across spine (45%) & chest (55%) for natural human S-curve!
    B.spine.rotation.set(
      pose.torso.bend * DEG2RAD * 0.45,
      pose.torso.twist * DEG2RAD * 0.45,
      -pose.torso.sideBend * DEG2RAD * 0.45,
    );
    B.chest.rotation.set(
      pose.torso.bend * DEG2RAD * 0.55,
      pose.torso.twist * DEG2RAD * 0.55,
      -pose.torso.sideBend * DEG2RAD * 0.55,
    );

    // Subtle poised neck & head counterbalance
    B.neck.rotation.set(
      -pose.torso.bend * DEG2RAD * 0.3,
      -pose.torso.twist * DEG2RAD * 0.25,
      pose.torso.sideBend * DEG2RAD * 0.3,
    );
    B.head.rotation.set(0, 0, 0);

    // Left & Right Arms + SHOULDER POSITION (Clavicle offset!)
    this.applyArmPose(
      +1,
      pose.leftArm,
      baseShoulderX,
      baseShoulderY,
      B.leftClavicle,
      B.leftUpperArm,
      B.leftForearm,
    );
    this.applyArmPose(
      -1,
      pose.rightArm,
      baseShoulderX,
      baseShoulderY,
      B.rightClavicle,
      B.rightUpperArm,
      B.rightForearm,
    );

    // Left & Right Legs
    this.applyLegPose(+1, pose.leftLeg, B.leftThigh, B.leftShin);
    this.applyLegPose(-1, pose.rightLeg, B.rightThigh, B.rightShin);

    this.root.updateMatrixWorld(true);
    this.humanParts.skeleton.update();
    this.surfaceCollider.updateFromSkeleton(this.humanParts.skeleton, this.surfaceNeedsSnap);
    this.surfaceNeedsSnap = false;

    this.computeLandmarks(chestRX, chestRZ, waistRX, waistRZ, hipRX, hipRZ, baseShoulderX);
    this.rebuildColliders();
    this.updateGizmos();
  }

  public snapSurfaceColliderHistory() {
    if (this.surfaceCollider && this.humanParts) {
      this.surfaceCollider.updateFromSkeleton(this.humanParts.skeleton, true);
    }
  }

  private applyArmPose(
    side: 1 | -1,
    arm: ArmPose,
    baseShoulderX: number,
    baseShoulderY: number,
    clavBone: THREE.Bone,
    upperBone: THREE.Bone,
    foreBone: THREE.Bone,
  ) {
    const elevM = arm.shoulderPos.elevation * 0.01;
    const protM = arm.shoulderPos.protraction * 0.01;
    const widthM = arm.shoulderPos.width * 0.01;

    // Physical clavicle translation (relative to chest at y = 1.25)
    const sx = side * (baseShoulderX + widthM - Math.abs(protM) * 0.14);
    const sy = baseShoulderY - 1.25 + elevM;
    const sz = -0.006 + protM;
    clavBone.position.set(sx, sy, sz);
    // Subtle anatomical scapular tilt when shrugging
    clavBone.rotation.set(protM * 1.4, -side * protM * 1.6, side * elevM * 2.2);

    // Glenohumeral shoulder rotation
    upperBone.rotation.order = 'ZXY';
    upperBone.rotation.set(
      -arm.shoulderRaiseFront * DEG2RAD,
      -side * arm.shoulderInwardTurn * DEG2RAD,
      side * arm.shoulderRaiseSide * DEG2RAD,
    );

    // Elbow flexion & forearm pronation
    foreBone.rotation.order = 'XYZ';
    foreBone.rotation.set(
      -arm.elbowBend * DEG2RAD,
      -side * arm.elbowPronation * DEG2RAD,
      0,
    );
  }

  private applyLegPose(
    side: 1 | -1,
    leg: LegPose,
    thighBone: THREE.Bone,
    shinBone: THREE.Bone,
  ) {
    thighBone.rotation.order = 'ZXY';
    thighBone.rotation.set(
      -leg.hipRaiseFront * DEG2RAD,
      -side * leg.hipInwardTurn * DEG2RAD,
      side * leg.hipRaiseSide * DEG2RAD,
    );
    shinBone.rotation.set(leg.kneeBend * DEG2RAD, 0, 0);
  }

  private getWorldPos(obj: THREE.Object3D, offset?: THREE.Vector3): THREE.Vector3 {
    const v = offset ? offset.clone() : new THREE.Vector3();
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
    const B = this.humanParts.bones;
    const neckBase = this.getWorldPos(B.neck);
    const leftShoulder = this.getWorldPos(B.leftUpperArm);
    const rightShoulder = this.getWorldPos(B.rightUpperArm);

    this.landmarks = {
      cut: this.currentCut,
      pelvis: this.getWorldPos(B.pelvis),
      pelvisQuat: this.getWorldQuat(B.pelvis),
      waist: this.getWorldPos(B.spine, new THREE.Vector3(0, 0.04, 0)),
      chest: this.getWorldPos(B.chest),
      torsoQuat: this.getWorldQuat(B.chest),
      neckBase,
      neckTop: this.getWorldPos(B.head, new THREE.Vector3(0, -0.02, 0)),
      head: this.getWorldPos(B.head, new THREE.Vector3(0, 0.08, 0.01)),
      leftClavicleMid: neckBase.clone().lerp(leftShoulder, 0.52),
      rightClavicleMid: neckBase.clone().lerp(rightShoulder, 0.52),
      leftShoulder,
      rightShoulder,
      leftUpperArmQuat: this.getWorldQuat(B.leftUpperArm),
      rightUpperArmQuat: this.getWorldQuat(B.rightUpperArm),
      leftElbow: this.getWorldPos(B.leftForearm),
      rightElbow: this.getWorldPos(B.rightForearm),
      leftForearmQuat: this.getWorldQuat(B.leftForearm),
      rightForearmQuat: this.getWorldQuat(B.rightForearm),
      leftWrist: this.getWorldPos(this.leftWristMarker),
      rightWrist: this.getWorldPos(this.rightWristMarker),
      leftHip: this.getWorldPos(B.leftThigh),
      rightHip: this.getWorldPos(B.rightThigh),
      leftKnee: this.getWorldPos(B.leftShin),
      rightKnee: this.getWorldPos(B.rightShin),
      leftAnkle: this.getWorldPos(this.leftAnkleMarker),
      rightAnkle: this.getWorldPos(this.rightAnkleMarker),
      leftThighQuat: this.getWorldQuat(B.leftThigh),
      rightThighQuat: this.getWorldQuat(B.rightThigh),
      leftShinQuat: this.getWorldQuat(B.leftShin),
      rightShinQuat: this.getWorldQuat(B.rightShin),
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

    const addTaperedCapsule = (a: THREE.Vector3, b: THREE.Vector3, rA: number, rB: number, tag: string) => {
      list.push({ type: 'taperedCapsule', a: a.clone(), b: b.clone(), r: rA, rB, tag });
    };

    const addSphere = (a: THREE.Vector3, r: number, tag: string) => {
      list.push({ type: 'sphere', a: a.clone(), r, tag });
    };

    // Tight inner anatomical safety core (-5mm inside rendered skin!):
    // Prevents deep tunneling during rapid pose snaps while letting SkinnedBodyCollider
    // perform millimeter-accurate surface wrapping over waist, bust, spine, shoulders, and limbs!
    const isMens = this.currentCut === 'mens';
    const armScale = isMens ? 1.12 : 0.96;
    const legScale = isMens ? 1.04 : 1.0;

    addEllipsoid(L.chest, L.chestRadiusX - 0.008, 0.135, L.chestRadiusZ - 0.008, L.torsoQuat, 'torso');
    addEllipsoid(L.waist, L.waistRadiusX - 0.008, 0.092, L.waistRadiusZ - 0.008, L.torsoQuat, 'waist');
    addEllipsoid(L.pelvis, L.hipRadiusX - 0.008, 0.105, L.hipRadiusZ - 0.008, L.pelvisQuat, 'pelvis');
    addTaperedCapsule(L.neckBase, L.neckTop, 0.041, 0.039, 'neck');
    addSphere(L.head, 0.088, 'head');

    // Anatomically tapered inner limb cores (never ballooned constant cylinders!)
    addSphere(L.leftShoulder, 0.044 * armScale, 'leftShoulder');
    addSphere(L.rightShoulder, 0.044 * armScale, 'rightShoulder');
    addTaperedCapsule(L.leftShoulder, L.leftElbow, 0.043 * armScale, 0.032 * armScale, 'leftUpperArm');
    addTaperedCapsule(L.rightShoulder, L.rightElbow, 0.043 * armScale, 0.032 * armScale, 'rightUpperArm');
    addTaperedCapsule(L.leftElbow, L.leftWrist, 0.033 * armScale, 0.019 * armScale, 'leftForearm');
    addTaperedCapsule(L.rightElbow, L.rightWrist, 0.033 * armScale, 0.019 * armScale, 'rightForearm');

    addTaperedCapsule(L.leftHip, L.leftKnee, 0.070 * legScale, 0.043 * legScale, 'leftThigh');
    addTaperedCapsule(L.rightHip, L.rightKnee, 0.070 * legScale, 0.043 * legScale, 'rightThigh');
    addTaperedCapsule(L.leftKnee, L.leftAnkle, 0.044 * legScale, 0.029 * legScale, 'leftShin');
    addTaperedCapsule(L.rightKnee, L.rightAnkle, 0.044 * legScale, 0.029 * legScale, 'rightShin');

    this.colliders = list;
  }

  public getColliders(): BodyCollider[] {
    return this.colliders;
  }

  public getSurfaceCollider(): SkinnedBodyCollider {
    return this.surfaceCollider;
  }

  public getJointWorldPosition(id: JointGizmoId): THREE.Vector3 {
    const L = this.landmarks;
    switch (id) {
      case 'leftShoulderPos': return L.leftShoulder;
      case 'rightShoulderPos': return L.rightShoulder;
      case 'chest': return L.chest;
      case 'leftElbow': return L.leftElbow;
      case 'rightElbow': return L.rightElbow;
      case 'leftWrist': return L.leftWrist;
      case 'rightWrist': return L.rightWrist;
      case 'leftKnee': return L.leftKnee;
      case 'rightKnee': return L.rightKnee;
    }
  }

  private updateGizmos() {
    if (!this.landmarks) return;
    const L = this.landmarks;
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
      L.leftKnee, L.leftAnkle,
      L.pelvis, L.rightHip,
      L.rightHip, L.rightKnee,
    ];

    const frontAttr = this.boneLinesFront.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pts.length; i++) {
      frontAttr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
    }
    frontAttr.needsUpdate = true;
    this.boneLinesBack.geometry.getAttribute('position').needsUpdate = true;
    this.boneLinesBack.computeLineDistances();

    // Update all joint dot positions
    for (const id of Object.keys(this.dotVisuals) as JointGizmoId[]) {
      this.dotVisuals[id].group.position.copy(this.getJointWorldPosition(id));
    }

    // Position the Active Selected Joint's Interactive Arcs / Shoulder Axis Arrows!
    const selPos = this.getJointWorldPosition(this.selectedJoint);
    this.activeManipulatorGroup.position.copy(selPos);

    const isShoulderPos =
      this.selectedJoint === 'leftShoulderPos' || this.selectedJoint === 'rightShoulderPos';
    this.shoulderAxisGroup.visible = isShoulderPos;
    this.bendArcGroup.visible = !isShoulderPos;
    this.twistRingGroup.visible = !isShoulderPos;

    if (isShoulderPos) {
      // Orient X arrow outward for Left (+X) vs Right (-X)
      this.shoulderAxisGroup.quaternion.copy(L.torsoQuat);
    } else if (this.selectedJoint === 'leftElbow' || this.selectedJoint === 'leftWrist') {
      this.activeManipulatorGroup.quaternion.copy(L.leftUpperArmQuat);
    } else if (this.selectedJoint === 'rightElbow' || this.selectedJoint === 'rightWrist') {
      this.activeManipulatorGroup.quaternion.copy(L.rightUpperArmQuat);
    } else {
      this.activeManipulatorGroup.quaternion.copy(L.torsoQuat);
    }

    this.updateGizmoHighlights();
  }

  private updateGizmoHighlights() {
    for (const id of Object.keys(this.dotVisuals) as JointGizmoId[]) {
      const item = this.dotVisuals[id];
      const isSelected = id === this.selectedJoint;
      const isHovered = id === this.hoveredJoint;
      item.ring.visible = isSelected || isHovered;
      (item.ring.material as THREE.MeshBasicMaterial).color.setHex(
        isSelected ? 0x111827 : 0x38bdf8,
      );
      const scale = isSelected ? 1.22 : isHovered ? 1.15 : 1.0;
      item.core.scale.setScalar(scale);
    }
  }
}
