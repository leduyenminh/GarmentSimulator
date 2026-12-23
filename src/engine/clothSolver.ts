import * as THREE from 'three';
import { BodyCollider, RigLandmarks } from './mannequinRig';
import { WindSettings } from '../types/simulator';
import {
  FabricWeaveType,
  getFabricNormalMap,
  getFabricRoughnessMap,
  getGarmentPatternTexture,
  PatternKey,
} from './fabricMaterials';

export type BoneFrameId =
  | 'torso'
  | 'pelvis'
  | 'neck'
  | 'leftShoulder'
  | 'rightShoulder'
  | 'leftClavicle'
  | 'rightClavicle'
  | 'leftUpperArm'
  | 'rightUpperArm'
  | 'leftForearm'
  | 'rightForearm'
  | 'leftThigh'
  | 'rightThigh';

export interface VertexAttachment {
  vertexIndex: number;
  frameA: BoneFrameId;
  offsetA: [number, number, number];
  frameB?: BoneFrameId;
  offsetB?: [number, number, number];
  blendB?: number;
  /** 1.0 = rigid seam pin, 0.02..0.7 = soft structural tether */
  strength: number;
}

export interface ClothPanelSpec {
  id: string;
  colorSlot: 'primary' | 'secondary' | 'accent' | 'trim';
  positions: number[];
  uvs: number[];
  indices: number[];
  invMasses: number[];
  stretchEdges: number[];
  stretchRestScale?: number[];
  bendEdges: number[];
  attachments: VertexAttachment[];
  vertexColorSlots?: Array<'primary' | 'secondary' | 'accent' | 'trim'>;
  /** Woven fabric texture type (silk, cotton, linen, brocade, wool) */
  weave?: FabricWeaveType;
  /** Crisp UV-mapped garment pattern texture (replaces blurry vertex colors!) */
  pattern?: PatternKey;
  stiffnessScale?: number;
  windScale?: number;
  ignoreColliderTags?: string[];
}

export interface SeamStitchSpec {
  panelA: string;
  vertexA: number;
  panelB: string;
  vertexB: number;
  restLen?: number;
}

export interface BuiltGarment {
  panels: ClothPanelSpec[];
  stitches?: SeamStitchSpec[];
  extraColliders: (L: RigLandmarks) => BodyCollider[];
  rigidMeshes?: (
    L: RigLandmarks,
    palette: Record<'primary' | 'secondary' | 'accent' | 'trim', string>,
  ) => THREE.Group;
}

interface FrameTransform {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
}

interface RuntimePanel {
  spec: ClothPanelSpec;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshPhysicalMaterial;
  vertexCount: number;
  pos: Float32Array;
  prevPos: Float32Array;
  invMass: Float32Array;
  baseRGB: Float32Array;
  colorArr: Float32Array;
  lapSum: Float32Array;
  lapCount: Uint16Array;
  stretchA: Int32Array;
  stretchB: Int32Array;
  stretchRest: Float32Array;
  bendA: Int32Array;
  bendB: Int32Array;
  bendRest: Float32Array;
  attachments: VertexAttachment[];
  stiffnessScale: number;
  windScale: number;
  ignoreTags: Set<string>;
}

interface RuntimeStitch {
  pA: number;
  vA: number;
  pB: number;
  vB: number;
  restLen: number;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _tmp1 = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
const _windVec = new THREE.Vector3();

function computeFrameMap(L: RigLandmarks): Record<BoneFrameId, FrameTransform> {
  return {
    torso: { pos: L.chest, quat: L.torsoQuat },
    pelvis: { pos: L.pelvis, quat: L.pelvisQuat },
    neck: { pos: L.neckBase, quat: L.torsoQuat },
    leftShoulder: { pos: L.leftShoulder, quat: L.torsoQuat },
    rightShoulder: { pos: L.rightShoulder, quat: L.torsoQuat },
    leftClavicle: { pos: L.leftClavicleMid, quat: L.torsoQuat },
    rightClavicle: { pos: L.rightClavicleMid, quat: L.torsoQuat },
    leftUpperArm: { pos: L.leftShoulder, quat: L.leftUpperArmQuat },
    rightUpperArm: { pos: L.rightShoulder, quat: L.rightUpperArmQuat },
    leftForearm: { pos: L.leftElbow, quat: L.leftForearmQuat },
    rightForearm: { pos: L.rightElbow, quat: L.rightForearmQuat },
    leftThigh: { pos: L.leftHip, quat: L.leftThighQuat },
    rightThigh: { pos: L.rightHip, quat: L.rightThighQuat },
  };
}

export class ClothSolver {
  public readonly group = new THREE.Group();
  private panels: RuntimePanel[] = [];
  private stitches: RuntimeStitch[] = [];
  private extraCollidersFn: ((L: RigLandmarks) => BodyCollider[]) | null = null;
  private rigidGroup: THREE.Group | null = null;
  private rigidBuilderFn: BuiltGarment['rigidMeshes'] | null = null;
  private currentPalette: Record<'primary' | 'secondary' | 'accent' | 'trim', string> = {
    primary: '#eeeae2',
    secondary: '#e2dcd2',
    accent: '#d4ccc0',
    trim: '#cfc5b6',
  };

  private simTime = 0;

  private grabState: {
    panelIndex: number;
    anchorVertex: number;
    affected: Array<{ idx: number; weight: number; offset: THREE.Vector3 }>;
    target: THREE.Vector3;
  } | null = null;

  public loadGarment(
    built: BuiltGarment,
    landmarks: RigLandmarks,
    palette: Record<'primary' | 'secondary' | 'accent' | 'trim', string>,
    creases: number,
    isStudioNeutral = false,
  ) {
    this.dispose();
    this.currentPalette = { ...palette };
    this.extraCollidersFn = built.extraColliders;
    this.rigidBuilderFn = built.rigidMeshes ?? null;

    const frames = computeFrameMap(landmarks);
    const panelIdToIndex = new Map<string, number>();
    const tmpCol = new THREE.Color();

    for (const spec of built.panels) {
      const vertexCount = spec.positions.length / 3;
      const pos = new Float32Array(spec.positions);
      const prevPos = new Float32Array(spec.positions);
      const invMass = new Float32Array(spec.invMasses);

      this.applyAttachmentsToArrays(spec.attachments, frames, pos, prevPos, true);

      const sCount = spec.stretchEdges.length / 2;
      const stretchA = new Int32Array(sCount);
      const stretchB = new Int32Array(sCount);
      const stretchRest = new Float32Array(sCount);
      const lapCount = new Uint16Array(vertexCount);

      for (let i = 0; i < sCount; i++) {
        const a = spec.stretchEdges[i * 2];
        const b = spec.stretchEdges[i * 2 + 1];
        stretchA[i] = a;
        stretchB[i] = b;
        lapCount[a]++;
        lapCount[b]++;
        const dx = spec.positions[b * 3] - spec.positions[a * 3];
        const dy = spec.positions[b * 3 + 1] - spec.positions[a * 3 + 1];
        const dz = spec.positions[b * 3 + 2] - spec.positions[a * 3 + 2];
        const scale = spec.stretchRestScale ? spec.stretchRestScale[i] : 1;
        stretchRest[i] = Math.max(0.002, Math.hypot(dx, dy, dz) * scale);
      }

      const bCount = spec.bendEdges.length / 2;
      const bendA = new Int32Array(bCount);
      const bendB = new Int32Array(bCount);
      const bendRest = new Float32Array(bCount);
      for (let i = 0; i < bCount; i++) {
        const a = spec.bendEdges[i * 2];
        const b = spec.bendEdges[i * 2 + 1];
        bendA[i] = a;
        bendB[i] = b;
        const dx = spec.positions[b * 3] - spec.positions[a * 3];
        const dy = spec.positions[b * 3 + 1] - spec.positions[a * 3 + 1];
        const dz = spec.positions[b * 3 + 2] - spec.positions[a * 3 + 2];
        bendRest[i] = Math.max(0.003, Math.hypot(dx, dy, dz));
      }

      // Base vertex RGB + live AO-modulated vertex color buffer (for sculptural fold valley depth!)
      const baseRGB = new Float32Array(vertexCount * 3);
      const colorArr = new Float32Array(vertexCount * 3);
      const usePatternTex = Boolean(spec.pattern && spec.pattern !== 'plain');
      const hasPerVertSlot =
        !usePatternTex && Boolean(spec.vertexColorSlots && spec.vertexColorSlots.length === vertexCount);
      for (let i = 0; i < vertexCount; i++) {
        if (usePatternTex) {
          // Diffuse color comes from crisp UV pattern texture; vertex colors provide pure fold-valley AO!
          baseRGB[i * 3] = 1;
          baseRGB[i * 3 + 1] = 1;
          baseRGB[i * 3 + 2] = 1;
          colorArr[i * 3] = 1;
          colorArr[i * 3 + 1] = 1;
          colorArr[i * 3 + 2] = 1;
        } else {
          const slot = hasPerVertSlot && spec.vertexColorSlots ? spec.vertexColorSlots[i] : spec.colorSlot;
          tmpCol.set(palette[slot]);
          baseRGB[i * 3] = tmpCol.r;
          baseRGB[i * 3 + 1] = tmpCol.g;
          baseRGB[i * 3 + 2] = tmpCol.b;
          colorArr[i * 3] = tmpCol.r;
          colorArr[i * 3 + 1] = tmpCol.g;
          colorArr[i * 3 + 2] = tmpCol.b;
        }
      }

      const geometry = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(pos, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const colAttr = new THREE.BufferAttribute(colorArr, 3);
      colAttr.setUsage(THREE.DynamicDrawUsage);

      geometry.setAttribute('position', posAttr);
      geometry.setAttribute('color', colAttr);
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(spec.uvs), 2));
      geometry.setIndex(spec.indices);
      geometry.computeVertexNormals();

      // Physical woven fabric material with micro-weave normal map, roughness map, studio sheen & anti-clip polygonOffset!
      const weave: FabricWeaveType = spec.weave ?? 'cotton';
      const normalMap = getFabricNormalMap(weave);
      const roughnessMap = getFabricRoughnessMap(weave);
      const patternMap = usePatternTex && spec.pattern
        ? getGarmentPatternTexture(spec.pattern, palette, isStudioNeutral)
        : null;

      const material = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#ffffff'),
        map: patternMap,
        normalMap,
        normalScale: new THREE.Vector2(weave === 'silk' ? 0.24 : 0.42, weave === 'silk' ? 0.24 : 0.42),
        roughnessMap,
        vertexColors: true,
        roughness: THREE.MathUtils.lerp(0.92, 0.70, creases),
        metalness: 0.0,
        sheen: weave === 'silk' || weave === 'brocade' ? 0.62 : 0.38,
        sheenRoughness: weave === 'silk' ? 0.52 : 0.78,
        sheenColor: new THREE.Color('#fffdf8'),
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.panelIndex = this.panels.length;
      mesh.userData.isCloth = true;

      this.group.add(mesh);
      panelIdToIndex.set(spec.id, this.panels.length);

      this.panels.push({
        spec,
        mesh,
        geometry,
        material,
        vertexCount,
        pos,
        prevPos,
        invMass,
        baseRGB,
        colorArr,
        lapSum: new Float32Array(vertexCount * 3),
        lapCount,
        stretchA,
        stretchB,
        stretchRest,
        bendA,
        bendB,
        bendRest,
        attachments: spec.attachments,
        stiffnessScale: spec.stiffnessScale ?? 1.0,
        windScale: spec.windScale ?? 1.0,
        ignoreTags: new Set(spec.ignoreColliderTags ?? []),
      });
    }

    // Build cross-panel seam stitch constraints
    this.stitches = [];
    if (built.stitches) {
      for (const st of built.stitches) {
        const pA = panelIdToIndex.get(st.panelA);
        const pB = panelIdToIndex.get(st.panelB);
        if (pA !== undefined && pB !== undefined) {
          this.stitches.push({
            pA,
            vA: st.vertexA,
            pB,
            vB: st.vertexB,
            restLen: st.restLen ?? 0.008,
          });
        }
      }
    }

    this.updateFoldCavityShading(creases);
    this.rebuildRigidMeshes(landmarks);
  }

  public updatePalette(
    palette: Record<'primary' | 'secondary' | 'accent' | 'trim', string>,
    creases: number,
    isStudioNeutral = false,
  ) {
    this.currentPalette = { ...palette };
    const tmpCol = new THREE.Color();
    for (const p of this.panels) {
      const usePatternTex = Boolean(p.spec.pattern && p.spec.pattern !== 'plain');
      if (usePatternTex && p.spec.pattern) {
        p.material.map = getGarmentPatternTexture(p.spec.pattern, palette, isStudioNeutral);
        p.material.needsUpdate = true;
        for (let i = 0; i < p.vertexCount; i++) {
          p.baseRGB[i * 3] = 1;
          p.baseRGB[i * 3 + 1] = 1;
          p.baseRGB[i * 3 + 2] = 1;
        }
      } else {
        const hasPerVertSlot = Boolean(
          p.spec.vertexColorSlots && p.spec.vertexColorSlots.length === p.vertexCount,
        );
        for (let i = 0; i < p.vertexCount; i++) {
          const slot =
            hasPerVertSlot && p.spec.vertexColorSlots ? p.spec.vertexColorSlots[i] : p.spec.colorSlot;
          tmpCol.set(palette[slot]);
          p.baseRGB[i * 3] = tmpCol.r;
          p.baseRGB[i * 3 + 1] = tmpCol.g;
          p.baseRGB[i * 3 + 2] = tmpCol.b;
        }
      }
      p.material.roughness = THREE.MathUtils.lerp(0.92, 0.68, creases);
    }
    this.updateFoldCavityShading(creases);

    if (this.rigidGroup) {
      this.rigidGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const slot = m.userData.colorSlot as 'primary' | 'secondary' | 'accent' | 'trim' | undefined;
          if (slot && m.material instanceof THREE.MeshStandardMaterial) {
            m.material.color.set(palette[slot]);
          }
        }
      });
    }
  }

  public getClothMeshes(): THREE.Mesh[] {
    return this.panels.map((p) => p.mesh);
  }

  private rebuildRigidMeshes(landmarks: RigLandmarks) {
    if (this.rigidGroup) {
      this.group.remove(this.rigidGroup);
      this.rigidGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
          const mat = (obj as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
      this.rigidGroup = null;
    }
    if (this.rigidBuilderFn) {
      this.rigidGroup = this.rigidBuilderFn(landmarks, this.currentPalette);
      this.group.add(this.rigidGroup);
    }
  }

  public updateRigidMeshes(landmarks: RigLandmarks) {
    if (this.rigidBuilderFn) {
      this.rebuildRigidMeshes(landmarks);
    }
  }

  private applyAttachmentsToArrays(
    attachments: VertexAttachment[],
    frames: Record<BoneFrameId, FrameTransform>,
    pos: Float32Array,
    prevPos: Float32Array,
    hardSnapAll: boolean,
  ) {
    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      const fA = frames[att.frameA];
      _vA.set(att.offsetA[0], att.offsetA[1], att.offsetA[2]).applyQuaternion(fA.quat).add(fA.pos);

      if (att.frameB && att.offsetB && att.blendB !== undefined) {
        const fB = frames[att.frameB];
        _vB.set(att.offsetB[0], att.offsetB[1], att.offsetB[2]).applyQuaternion(fB.quat).add(fB.pos);
        _vA.lerp(_vB, att.blendB);
      }

      const idx3 = att.vertexIndex * 3;
      if (att.strength >= 0.99 || hardSnapAll) {
        pos[idx3] = _vA.x;
        pos[idx3 + 1] = _vA.y;
        pos[idx3 + 2] = _vA.z;
        if (hardSnapAll) {
          prevPos[idx3] = _vA.x;
          prevPos[idx3 + 1] = _vA.y;
          prevPos[idx3 + 2] = _vA.z;
        }
      } else {
        const s = att.strength;
        pos[idx3] += (_vA.x - pos[idx3]) * s;
        pos[idx3 + 1] += (_vA.y - pos[idx3 + 1]) * s;
        pos[idx3 + 2] += (_vA.z - pos[idx3 + 2]) * s;
      }
    }
  }

  /** Computes subtle studio fold-valley ambient occlusion from mesh mean curvature so every crease pops clearly! */
  private updateFoldCavityShading(creases: number) {
    const cavityStrength = 10.5 + creases * 14.0;
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      const n = p.vertexCount;
      const pos = p.pos;
      const lap = p.lapSum;
      const cnt = p.lapCount;
      const normAttr = p.geometry.getAttribute('normal') as THREE.BufferAttribute;
      const normArr = normAttr.array as Float32Array;
      const base = p.baseRGB;
      const col = p.colorArr;

      lap.fill(0);
      const sLen = p.stretchA.length;
      for (let e = 0; e < sLen; e++) {
        const a = p.stretchA[e];
        const b = p.stretchB[e];
        const a3 = a * 3;
        const b3 = b * 3;
        lap[a3] += pos[b3];
        lap[a3 + 1] += pos[b3 + 1];
        lap[a3 + 2] += pos[b3 + 2];
        lap[b3] += pos[a3];
        lap[b3 + 1] += pos[a3 + 1];
        lap[b3 + 2] += pos[a3 + 2];
      }

      for (let i = 0; i < n; i++) {
        const c = cnt[i];
        const i3 = i * 3;
        let shade = 1.0;
        if (c > 0) {
          const invC = 1 / c;
          const lx = lap[i3] * invC - pos[i3];
          const ly = lap[i3 + 1] * invC - pos[i3 + 1];
          const lz = lap[i3 + 2] * invC - pos[i3 + 2];
          // Positive dot(laplacian, normal) => concave fold valley (ambient occlusion shadow)
          const curv = lx * normArr[i3] + ly * normArr[i3 + 1] + lz * normArr[i3 + 2];
          if (curv > 0) {
            shade = Math.max(0.74, 1.0 - curv * cavityStrength);
          } else {
            shade = Math.min(1.04, 1.0 - curv * cavityStrength * 0.22);
          }
        }
        col[i3] = Math.min(1, base[i3] * shade);
        col[i3 + 1] = Math.min(1, base[i3 + 1] * shade);
        col[i3 + 2] = Math.min(1, base[i3 + 2] * shade);
      }

      (p.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public step(
    dt: number,
    landmarks: RigLandmarks,
    bodyColliders: BodyCollider[],
    stiffness: number,
    creases: number,
    wind: WindSettings,
    substeps = 5,
  ) {
    if (wind.freeze && !this.grabState) {
      return;
    }

    const clampedDt = Math.min(dt, 1 / 30);
    const subDt = clampedDt / substeps;
    const frames = computeFrameMap(landmarks);
    const extra = this.extraCollidersFn ? this.extraCollidersFn(landmarks) : [];
    const allColliders = extra.length > 0 ? [...bodyColliders, ...extra] : bodyColliders;

    this.simTime += clampedDt;

    _windVec.set(0, 0, 0);
    if (wind.speed > 0.01) {
      const mag = wind.speed * 1.45;
      switch (wind.direction) {
        case 'front':
          _windVec.set(0, 0.12 * mag, -mag);
          break;
        case 'back':
          _windVec.set(0, 0.12 * mag, mag);
          break;
        case 'left':
          _windVec.set(-mag, 0.1 * mag, 0);
          break;
        case 'right':
          _windVec.set(mag, 0.1 * mag, 0);
          break;
      }
    }

    // Tuned XPBD bending compliance for organic soft cloth folds vs crisp brocade
    const baseBendCompliance = Math.pow(10, -1.45 - stiffness * 0.65);
    const stretchCompliance = 0.00014;
    const gravity = -9.6;
    const damping = THREE.MathUtils.lerp(0.986, 0.968, (stiffness + 2) / 4);
    const invSubDt2 = 1 / (subDt * subDt);
    const alphaStretch = stretchCompliance * invSubDt2;

    for (let s = 0; s < substeps; s++) {
      // 1. Integrate + Attachments + Grab + Internal Constraints per panel
      for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
        const p = this.panels[pIdx];
        const pos = p.pos;
        const prev = p.prevPos;
        const invMass = p.invMass;
        const n = p.vertexCount;
        const bendComp = (baseBendCompliance / p.stiffnessScale) * (1.2 - creases * 0.45);
        const alphaBend = bendComp * invSubDt2;
        const panelWind = wind.speed > 0.01 ? p.windScale : 0;

        for (let i = 0; i < n; i++) {
          if (invMass[i] === 0) continue;
          const i3 = i * 3;
          const x = pos[i3];
          const y = pos[i3 + 1];
          const z = pos[i3 + 2];

          let vx = (x - prev[i3]) * damping;
          let vy = (y - prev[i3 + 1]) * damping;
          let vz = (z - prev[i3 + 2]) * damping;

          const speedSq = vx * vx + vy * vy + vz * vz;
          if (speedSq > 0.0020) {
            const scale = 0.045 / Math.sqrt(speedSq);
            vx *= scale;
            vy *= scale;
            vz *= scale;
          }

          prev[i3] = x;
          prev[i3 + 1] = y;
          prev[i3 + 2] = z;

          let fx = 0;
          let fy = gravity;
          let fz = 0;

          if (panelWind > 0) {
            const gust =
              0.72 +
              0.38 * Math.sin(this.simTime * 3.1 + y * 4.5 + x * 3.2) +
              0.22 * Math.cos(this.simTime * 5.7 - z * 5.0 + x * 4.0);
            const flutter = 0.25 * Math.sin(this.simTime * 6.8 + y * 8.0 + x * 6.0) * wind.speed;
            fx += (_windVec.x * gust + flutter * 0.35) * panelWind;
            fy += (_windVec.y * gust + Math.abs(flutter) * 0.15) * panelWind;
            fz += (_windVec.z * gust + flutter * 0.35) * panelWind;
          }

          pos[i3] = x + vx + fx * subDt * subDt;
          pos[i3 + 1] = y + vy + fy * subDt * subDt;
          pos[i3 + 2] = z + vz + fz * subDt * subDt;
        }

        this.applyAttachmentsToArrays(p.attachments, frames, pos, prev, false);

        const grab = this.grabState;
        if (grab && grab.panelIndex === pIdx) {
          const tPos = grab.target;
          for (let g = 0; g < grab.affected.length; g++) {
            const grabbed = grab.affected[g];
            if (invMass[grabbed.idx] === 0) continue;
            const i3 = grabbed.idx * 3;
            const gx = tPos.x + grabbed.offset.x;
            const gy = tPos.y + grabbed.offset.y;
            const gz = tPos.z + grabbed.offset.z;
            const w = grabbed.weight * 0.65;
            pos[i3] += (gx - pos[i3]) * w;
            pos[i3 + 1] += (gy - pos[i3 + 1]) * w;
            pos[i3 + 2] += (gz - pos[i3 + 2]) * w;
          }
        }

        // Stretch & Shear Constraints
        const sLen = p.stretchA.length;
        for (let e = 0; e < sLen; e++) {
          const a = p.stretchA[e];
          const b = p.stretchB[e];
          const wA = invMass[a];
          const wB = invMass[b];
          const wSum = wA + wB;
          if (wSum === 0) continue;

          const a3 = a * 3;
          const b3 = b * 3;
          const dx = pos[b3] - pos[a3];
          const dy = pos[b3 + 1] - pos[a3 + 1];
          const dz = pos[b3 + 2] - pos[a3 + 2];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-6) continue;

          const diff = (dist - p.stretchRest[e]) / (dist * (wSum + alphaStretch));
          const cx = dx * diff;
          const cy = dy * diff;
          const cz = dz * diff;

          if (wA > 0) {
            pos[a3] += cx * wA;
            pos[a3 + 1] += cy * wA;
            pos[a3 + 2] += cz * wA;
          }
          if (wB > 0) {
            pos[b3] -= cx * wB;
            pos[b3 + 1] -= cy * wB;
            pos[b3 + 2] -= cz * wB;
          }
        }

        // Bending Constraints
        const bLen = p.bendA.length;
        for (let e = 0; e < bLen; e++) {
          const a = p.bendA[e];
          const b = p.bendB[e];
          const wA = invMass[a];
          const wB = invMass[b];
          const wSum = wA + wB;
          if (wSum === 0) continue;

          const a3 = a * 3;
          const b3 = b * 3;
          const dx = pos[b3] - pos[a3];
          const dy = pos[b3 + 1] - pos[a3 + 1];
          const dz = pos[b3 + 2] - pos[a3 + 2];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-6) continue;

          const diff = (dist - p.bendRest[e]) / (dist * (wSum + alphaBend));
          const cx = dx * diff;
          const cy = dy * diff;
          const cz = dz * diff;

          if (wA > 0) {
            pos[a3] += cx * wA;
            pos[a3 + 1] += cy * wA;
            pos[a3 + 2] += cz * wA;
          }
          if (wB > 0) {
            pos[b3] -= cx * wB;
            pos[b3 + 1] -= cy * wB;
            pos[b3 + 2] -= cz * wB;
          }
        }
      }

      // 2. Cross-Panel Seam Stitches (connects sleeves <-> bodice <-> skirts seamlessly!)
      for (let k = 0; k < this.stitches.length; k++) {
        const st = this.stitches[k];
        const panelA = this.panels[st.pA];
        const panelB = this.panels[st.pB];
        const wA = panelA.invMass[st.vA];
        const wB = panelB.invMass[st.vB];
        const wSum = wA + wB;
        if (wSum === 0) continue;

        const a3 = st.vA * 3;
        const b3 = st.vB * 3;
        const dx = panelB.pos[b3] - panelA.pos[a3];
        const dy = panelB.pos[b3 + 1] - panelA.pos[a3 + 1];
        const dz = panelB.pos[b3 + 2] - panelA.pos[a3 + 2];
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist <= st.restLen || dist < 1e-6) continue;

        const diff = (dist - st.restLen) / (dist * (wSum + alphaStretch * 2));
        if (wA > 0) {
          panelA.pos[a3] += dx * diff * wA;
          panelA.pos[a3 + 1] += dy * diff * wA;
          panelA.pos[a3 + 2] += dz * diff * wA;
        }
        if (wB > 0) {
          panelB.pos[b3] -= dx * diff * wB;
          panelB.pos[b3 + 1] -= dy * diff * wB;
          panelB.pos[b3 + 2] -= dz * diff * wB;
        }
      }

      // 3. Enforce pins first, THEN GUARANTEED FINAL COLLISION PROJECTION so body NEVER overlaps cloth!
      for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
        const p = this.panels[pIdx];
        this.applyAttachmentsToArrays(p.attachments, frames, p.pos, p.prevPos, false);
        this.resolveCollisions(p.pos, p.prevPos, p.invMass, p.vertexCount, allColliders, p.ignoreTags);
      }
    }

    // Update GPU buffers, smooth normals, and fold-valley cavity shading
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      (p.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      p.geometry.computeVertexNormals();
    }
    this.updateFoldCavityShading(creases);
  }

  private resolveCollisions(
    pos: Float32Array,
    prevPos: Float32Array,
    invMass: Float32Array,
    vertexCount: number,
    colliders: BodyCollider[],
    ignoreTags: Set<string>,
  ) {
    const floorY = 0.008;
    const friction = 0.28;

    for (let i = 0; i < vertexCount; i++) {
      // Even pinned seam vertices are pushed outside body colliders so shoulders/bust/neck NEVER poke through!
      const isPinned = invMass[i] === 0;
      const i3 = i * 3;
      let px = pos[i3];
      let py = pos[i3 + 1];
      let pz = pos[i3 + 2];
      let collided = false;

      if (!isPinned && py < floorY) {
        py = floorY;
        collided = true;
      }

      for (let c = 0; c < colliders.length; c++) {
        const col = colliders[c];
        if (ignoreTags.has(col.tag)) continue;

        if (col.type === 'sphere') {
          const dx = px - col.a.x;
          const dy = py - col.a.y;
          const dz = pz - col.a.z;
          const distSq = dx * dx + dy * dy + dz * dz;
          const r = col.r;
          if (distSq < r * r && distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            const push = (r - dist) / dist;
            px += dx * push;
            py += dy * push;
            pz += dz * push;
            collided = true;
          }
        } else if (col.type === 'capsule' && col.b) {
          const abx = col.b.x - col.a.x;
          const aby = col.b.y - col.a.y;
          const abz = col.b.z - col.a.z;
          const abLenSq = abx * abx + aby * aby + abz * abz;
          let t = 0;
          if (abLenSq > 1e-8) {
            t = ((px - col.a.x) * abx + (py - col.a.y) * aby + (pz - col.a.z) * abz) / abLenSq;
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
          }
          const cx = col.a.x + abx * t;
          const cy = col.a.y + aby * t;
          const cz = col.a.z + abz * t;
          const dx = px - cx;
          const dy = py - cy;
          const dz = pz - cz;
          const distSq = dx * dx + dy * dy + dz * dz;
          const r = col.r;
          if (distSq < r * r && distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            const push = (r - dist) / dist;
            px += dx * push;
            py += dy * push;
            pz += dz * push;
            collided = true;
          }
        } else if (col.type === 'ellipsoid' && col.radii && col.quat && col.invQuat) {
          const bdx = px - col.a.x;
          const bdy = py - col.a.y;
          const bdz = pz - col.a.z;
          if (bdx * bdx + bdy * bdy + bdz * bdz > col.r * col.r * 1.15) continue;

          _tmp1.set(bdx, bdy, bdz).applyQuaternion(col.invQuat);
          const rx = col.radii.x;
          const ry = col.radii.y;
          const rz = col.radii.z;
          const nx = _tmp1.x / rx;
          const ny = _tmp1.y / ry;
          const nz = _tmp1.z / rz;
          const ellipDistSq = nx * nx + ny * ny + nz * nz;

          if (ellipDistSq < 1.0 && ellipDistSq > 1e-8) {
            const scale = 1.0 / Math.sqrt(ellipDistSq);
            _tmp2.set(_tmp1.x * scale, _tmp1.y * scale, _tmp1.z * scale).applyQuaternion(col.quat);
            px = col.a.x + _tmp2.x;
            py = col.a.y + _tmp2.y;
            pz = col.a.z + _tmp2.z;
            collided = true;
          }
        }
      }

      if (collided) {
        // Tangential fabric-on-skin friction helps folds settle cleanly onto shoulders & elbows!
        prevPos[i3] += (px - prevPos[i3]) * friction;
        prevPos[i3 + 1] += (py - prevPos[i3 + 1]) * friction;
        prevPos[i3 + 2] += (pz - prevPos[i3 + 2]) * friction;
      }

      pos[i3] = px;
      pos[i3 + 1] = py;
      pos[i3 + 2] = pz;
    }
  }

  public startGrab(panelIndex: number, worldPoint: THREE.Vector3) {
    const p = this.panels[panelIndex];
    if (!p) return;

    let closestIdx = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < p.vertexCount; i++) {
      if (p.invMass[i] === 0) continue;
      const i3 = i * 3;
      const dx = p.pos[i3] - worldPoint.x;
      const dy = p.pos[i3 + 1] - worldPoint.y;
      const dz = p.pos[i3 + 2] - worldPoint.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        closestIdx = i;
      }
    }
    if (closestIdx < 0) return;

    const anchor = new THREE.Vector3(
      p.pos[closestIdx * 3],
      p.pos[closestIdx * 3 + 1],
      p.pos[closestIdx * 3 + 2],
    );

    const radius = 0.145;
    const affected: Array<{ idx: number; weight: number; offset: THREE.Vector3 }> = [];
    for (let i = 0; i < p.vertexCount; i++) {
      if (p.invMass[i] === 0) continue;
      const i3 = i * 3;
      const dx = p.pos[i3] - anchor.x;
      const dy = p.pos[i3 + 1] - anchor.y;
      const dz = p.pos[i3 + 2] - anchor.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist <= radius) {
        const t = dist / radius;
        const weight = Math.exp(-3.2 * t * t);
        affected.push({ idx: i, weight, offset: new THREE.Vector3(dx, dy, dz) });
      }
    }

    this.grabState = {
      panelIndex,
      anchorVertex: closestIdx,
      affected,
      target: anchor.clone(),
    };
  }

  public moveGrab(worldPoint: THREE.Vector3) {
    if (!this.grabState) return;
    this.grabState.target.copy(worldPoint);
  }

  public endGrab() {
    this.grabState = null;
  }

  public exportPositions(): number[] {
    const out: number[] = [];
    for (const p of this.panels) {
      for (let i = 0; i < p.pos.length; i++) {
        out.push(Number(p.pos[i].toFixed(4)));
      }
    }
    return out;
  }

  public importPositions(flat: number[]): boolean {
    let total = 0;
    for (const p of this.panels) total += p.pos.length;
    if (flat.length !== total) return false;

    let offset = 0;
    for (const p of this.panels) {
      for (let i = 0; i < p.pos.length; i++) {
        const val = flat[offset++];
        p.pos[i] = val;
        p.prevPos[i] = val;
      }
      (p.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      p.geometry.computeVertexNormals();
    }
    this.updateFoldCavityShading(0.45);
    return true;
  }

  public dispose() {
    this.grabState = null;
    this.stitches = [];
    for (const p of this.panels) {
      this.group.remove(p.mesh);
      p.geometry.dispose();
      p.material.dispose();
    }
    this.panels = [];
    if (this.rigidGroup) {
      this.group.remove(this.rigidGroup);
      this.rigidGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
          const mat = (obj as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
      this.rigidGroup = null;
    }
  }
}
