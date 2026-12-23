import * as THREE from 'three';
import { BodyCollider, RigLandmarks, SkinnedBodyCollider } from './mannequinRig';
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
  | 'rightThigh'
  | 'leftShin'
  | 'rightShin';

export const BONE_FRAME_ORDER: readonly BoneFrameId[] = [
  'torso',
  'pelvis',
  'neck',
  'leftShoulder',
  'rightShoulder',
  'leftClavicle',
  'rightClavicle',
  'leftUpperArm',
  'rightUpperArm',
  'leftForearm',
  'rightForearm',
  'leftThigh',
  'rightThigh',
  'leftShin',
  'rightShin',
];

export const BONE_FRAME_INDEX: Record<BoneFrameId, number> = {
  torso: 0,
  pelvis: 1,
  neck: 2,
  leftShoulder: 3,
  rightShoulder: 4,
  leftClavicle: 5,
  rightClavicle: 6,
  leftUpperArm: 7,
  rightUpperArm: 8,
  leftForearm: 9,
  rightForearm: 10,
  leftThigh: 11,
  rightThigh: 12,
  leftShin: 13,
  rightShin: 14,
};

const BONE_FRAME_COUNT = BONE_FRAME_ORDER.length;

/**
 * Per-vertex incremental pose-delta advection weights.
 * Applied ONLY when a bone moves between frames (zero force when stationary!) so fitted sleeves,
 * trouser legs, and bodices ride smoothly with rapid 150-degree limb swings without tunneling or
 * fighting natural gravity draping.
 */
export interface BoneTransportSpec {
  frameA: Uint8Array;
  frameB: Uint8Array;
  blendB: Float32Array;
  follow: Float32Array;
}

export interface VertexAttachment {
  vertexIndex: number;
  frameA: BoneFrameId;
  offsetA: [number, number, number];
  frameB?: BoneFrameId;
  offsetB?: [number, number, number];
  blendB?: number;
  /** 1.0 = rigid seam pin, 0.02..0.7 = soft compliant tether */
  strength: number;
}

export interface ClothPanelSpec {
  id: string;
  colorSlot: 'primary' | 'secondary' | 'accent' | 'trim';
  positions: number[];
  uvs: number[];
  indices: number[];
  invMasses: number[];
  /** Structural warp & weft edges (inextensible) */
  stretchEdges: number[];
  stretchRestScale?: number[];
  /** Diagonal bias shear edges (more compliant for natural 3D wrapping!) */
  shearEdges?: number[];
  /** Legacy 2-hop bend edges (optional; dihedral hinges are built automatically from indices!) */
  bendEdges: number[];
  attachments: VertexAttachment[];
  /** Optional incremental frame-delta bone advection for sleeves/trousers/bodice */
  boneTransport?: BoneTransportSpec;
  vertexColorSlots?: Array<'primary' | 'secondary' | 'accent' | 'trim'>;
  /** Woven fabric texture type (silk, cotton, linen, brocade, wool) */
  weave?: FabricWeaveType;
  /** Crisp UV-mapped garment pattern texture */
  pattern?: PatternKey;
  stiffnessScale?: number;
  windScale?: number;
  ignoreColliderTags?: string[];
  /** Garment layering index: 0 = inner trousers/skirt/tunic, 1 = main garment, 2 = outer obi/cloak/collar/overskirt */
  layer?: number;
  /** Explicit skin collision clearance in meters (defaults based on layer: 0.0045 / 0.006 / 0.010) */
  skinOffset?: number;
  /**
   * 0 = flat rest dihedral angles (natural draping & buckling folds),
   * 0.6..1.0 = preserve initial mesh crease/pleat angles (pleated skirts, mamianqun, hakama, collars!)
   */
  preservePleatAngles?: number;
  /** Optional shrink factor (<1.0, e.g. 0.96) applied to horizontal/circumferential stretch rest lengths during draping */
  tailorShrink?: number;
  /** Optional custom skin friction multiplier (default 0.55) */
  friction?: number;
}

export interface SeamStitchSpec {
  panelA: string;
  vertexA: number;
  panelB: string;
  vertexB: number;
  restLen?: number;
  /** Compliance multiplier (0 = ultra-stiff welded seam, higher = elastic stitch) */
  compliance?: number;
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
  avgEdgeLen: Float32Array;
  // Structural warp/weft edges
  stretchA: Int32Array;
  stretchB: Int32Array;
  stretchRest: Float32Array;
  stretchInitRest: Float32Array;
  stretchTargetRest: Float32Array;
  // Bias shear edges
  shearA: Int32Array;
  shearB: Int32Array;
  shearRest: Float32Array;
  // Triangle-pair isometric dihedral bending hinges (p0-p1 shared edge, p2 & p3 opposite vertices)
  hingeCount: number;
  hinge0: Int32Array;
  hinge1: Int32Array;
  hinge2: Int32Array;
  hinge3: Int32Array;
  hingeRestAngle: Float32Array;
  // Triangles for aerodynamic drag & wind
  triIndices: Uint32Array;
  attachments: VertexAttachment[];
  boneTransport?: BoneTransportSpec;
  stiffnessScale: number;
  windScale: number;
  layer: number;
  skinOffset: number;
  friction: number;
  ignoreTags: Set<string>;
}

interface RuntimeStitch {
  pA: number;
  vA: number;
  pB: number;
  vB: number;
  restLen: number;
  compliance: number;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _windVec = new THREE.Vector3();
const _interpPos = new THREE.Vector3();
const _interpQuat = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();

function computeFrameMap(L: RigLandmarks): Record<BoneFrameId, FrameTransform> {
  return {
    torso: { pos: L.chest.clone(), quat: L.torsoQuat.clone() },
    pelvis: { pos: L.pelvis.clone(), quat: L.pelvisQuat.clone() },
    neck: { pos: L.neckBase.clone(), quat: L.torsoQuat.clone() },
    leftShoulder: { pos: L.leftShoulder.clone(), quat: L.torsoQuat.clone() },
    rightShoulder: { pos: L.rightShoulder.clone(), quat: L.torsoQuat.clone() },
    leftClavicle: { pos: L.leftClavicleMid.clone(), quat: L.torsoQuat.clone() },
    rightClavicle: { pos: L.rightClavicleMid.clone(), quat: L.torsoQuat.clone() },
    leftUpperArm: { pos: L.leftShoulder.clone(), quat: L.leftUpperArmQuat.clone() },
    rightUpperArm: { pos: L.rightShoulder.clone(), quat: L.rightUpperArmQuat.clone() },
    leftForearm: { pos: L.leftElbow.clone(), quat: L.leftForearmQuat.clone() },
    rightForearm: { pos: L.rightElbow.clone(), quat: L.rightForearmQuat.clone() },
    leftThigh: { pos: L.leftHip.clone(), quat: L.leftThighQuat.clone() },
    rightThigh: { pos: L.rightHip.clone(), quat: L.rightThighQuat.clone() },
    leftShin: { pos: L.leftKnee.clone(), quat: L.leftShinQuat.clone() },
    rightShin: { pos: L.rightKnee.clone(), quat: L.rightShinQuat.clone() },
  };
}

/** Extract all interior triangle-pair dihedral bending hinges directly from mesh indices */
function extractDihedralHinges(
  indices: number[],
  positions: Float32Array,
  preserveFactor: number,
) {
  // Map directed edge (a -> b) to opposite vertex c of triangle (a, b, c)
  const edgeMap = new Map<string, { a: number; b: number; opp: number }>();
  const h0: number[] = [];
  const h1: number[] = [];
  const h2: number[] = [];
  const h3: number[] = [];
  const restAngles: number[] = [];

  const triCount = indices.length / 3;
  for (let t = 0; t < triCount; t++) {
    const tri = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
    for (let k = 0; k < 3; k++) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const c = tri[(k + 2) % 3];
      const revKey = `${b}_${a}`;
      const rev = edgeMap.get(revKey);
      if (rev) {
        // Shared edge (a, b) with triangle 1 = (a, b, c) and triangle 2 = (b, a, rev.opp)
        h0.push(a);
        h1.push(b);
        h2.push(c);
        h3.push(rev.opp);

        if (preserveFactor > 0.001) {
          const angle = computeSignedDihedral(positions, a, b, c, rev.opp);
          restAngles.push(angle * preserveFactor);
        } else {
          restAngles.push(0);
        }
        edgeMap.delete(revKey);
      } else {
        edgeMap.set(`${a}_${b}`, { a, b, opp: c });
      }
    }
  }

  return {
    count: h0.length,
    h0: new Int32Array(h0),
    h1: new Int32Array(h1),
    h2: new Int32Array(h2),
    h3: new Int32Array(h3),
    restAngle: new Float32Array(restAngles),
  };
}

function computeSignedDihedral(
  pos: Float32Array,
  v0: number,
  v1: number,
  v2: number,
  v3: number,
): number {
  const i0 = v0 * 3, i1 = v1 * 3, i2 = v2 * 3, i3 = v3 * 3;
  const ex = pos[i1] - pos[i0], ey = pos[i1 + 1] - pos[i0 + 1], ez = pos[i1 + 2] - pos[i0 + 2];
  const eLen = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (eLen < 1e-7) return 0;

  const p2x = pos[i2] - pos[i0], p2y = pos[i2 + 1] - pos[i0 + 1], p2z = pos[i2 + 2] - pos[i0 + 2];
  const p3x = pos[i3] - pos[i0], p3y = pos[i3 + 1] - pos[i0 + 1], p3z = pos[i3 + 2] - pos[i0 + 2];

  // n1 = e x p20, n2 = p30 x e
  const n1x = ey * p2z - ez * p2y;
  const n1y = ez * p2x - ex * p2z;
  const n1z = ex * p2y - ey * p2x;
  const l1 = Math.sqrt(n1x * n1x + n1y * n1y + n1z * n1z);

  const n2x = p3y * ez - p3z * ey;
  const n2y = p3z * ex - p3x * ez;
  const n2z = p3x * ey - p3y * ex;
  const l2 = Math.sqrt(n2x * n2x + n2y * n2y + n2z * n2z);

  if (l1 < 1e-9 || l2 < 1e-9) return 0;
  const inv1 = 1 / l1, inv2 = 1 / l2;
  const u1x = n1x * inv1, u1y = n1y * inv1, u1z = n1z * inv1;
  const u2x = n2x * inv2, u2y = n2y * inv2, u2z = n2z * inv2;

  let cosPhi = u1x * u2x + u1y * u2y + u1z * u2z;
  if (cosPhi > 1) cosPhi = 1;
  else if (cosPhi < -1) cosPhi = -1;

  // cross(u1, u2) . eHat
  const cx = u1y * u2z - u1z * u2y;
  const cy = u1z * u2x - u1x * u2z;
  const cz = u1x * u2y - u1y * u2x;
  const sinPhi = (cx * ex + cy * ey + cz * ez) / eLen;
  return Math.atan2(sinPhi, cosPhi);
}

export class ClothSolver {
  public readonly group = new THREE.Group();
  private panels: RuntimePanel[] = [];
  private stitches: RuntimeStitch[] = [];
  private extraCollidersFn: ((L: RigLandmarks) => BodyCollider[]) | null = null;
  private rigidGroup: THREE.Group | null = null;
  private rigidBuilderFn: BuiltGarment['rigidMeshes'] | null = null;
  private prevFrames: Record<BoneFrameId, FrameTransform> | null = null;
  private currentPalette: Record<'primary' | 'secondary' | 'accent' | 'trim', string> = {
    primary: '#eae6de',
    secondary: '#dfd8ce',
    accent: '#d0c7ba',
    trim: '#c8beae',
  };

  private simTime = 0;

  // Preallocated per-substep incremental rigid bone-delta transport buffers (zero GC!)
  private readonly bonePrevP = new Float32Array(BONE_FRAME_COUNT * 3);
  private readonly boneCurrP = new Float32Array(BONE_FRAME_COUNT * 3);
  private readonly boneRotM = new Float32Array(BONE_FRAME_COUNT * 9);
  private readonly boneMoved = new Uint8Array(BONE_FRAME_COUNT);

  // Spatial hash table for fast inter-layer pushout (outer panels over inner panels)
  private readonly layerHashSize = 4096;
  private readonly layerCellHead = new Int32Array(4096);
  private layerEntryPanel = new Int16Array(8192);
  private layerEntryVert = new Int32Array(8192);
  private layerEntryNext = new Int32Array(8192);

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
    this.prevFrames = frames;
    const panelIdToIndex = new Map<string, number>();
    const tmpCol = new THREE.Color();

    for (const spec of built.panels) {
      const vertexCount = spec.positions.length / 3;
      const pos = new Float32Array(spec.positions);
      const prevPos = new Float32Array(spec.positions);
      const invMass = new Float32Array(spec.invMasses);

      this.applyHardAttachments(spec.attachments, frames, frames, pos, prevPos, 1.0, true);

      // Structural stretch edges + scale-invariant average edge length for fold AO
      const sCount = spec.stretchEdges.length / 2;
      const stretchA = new Int32Array(sCount);
      const stretchB = new Int32Array(sCount);
      const stretchRest = new Float32Array(sCount);
      const stretchInitRest = new Float32Array(sCount);
      const stretchTargetRest = new Float32Array(sCount);
      const lapCount = new Uint16Array(vertexCount);
      const edgeLenSum = new Float32Array(vertexCount);
      const tailorShrink = spec.tailorShrink ?? 1.0;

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
        const rawLen = Math.max(0.002, Math.sqrt(dx * dx + dy * dy + dz * dz));
        const scale = spec.stretchRestScale ? spec.stretchRestScale[i] : 1;
        // Only apply horizontal tailoring shrink to primarily horizontal edges (not vertical length!)
        const horizRatio = Math.sqrt(dx * dx + dz * dz) / rawLen;
        const shrinkMul = 1 - (1 - tailorShrink) * horizRatio;
        const initL = Math.max(0.002, rawLen * scale);
        const targetL = Math.max(0.002, initL * shrinkMul);
        stretchInitRest[i] = initL;
        stretchTargetRest[i] = targetL;
        stretchRest[i] = targetL;
        edgeLenSum[a] += rawLen;
        edgeLenSum[b] += rawLen;
      }

      const avgEdgeLen = new Float32Array(vertexCount);
      for (let i = 0; i < vertexCount; i++) {
        avgEdgeLen[i] = lapCount[i] > 0 ? Math.max(0.004, edgeLenSum[i] / lapCount[i]) : 0.02;
      }

      // Bias shear edges (optional separate diagonal array for realistic anisotropic woven drape!)
      const rawShear = spec.shearEdges ?? [];
      const shCount = rawShear.length / 2;
      const shearA = new Int32Array(shCount);
      const shearB = new Int32Array(shCount);
      const shearRest = new Float32Array(shCount);
      for (let i = 0; i < shCount; i++) {
        const a = rawShear[i * 2];
        const b = rawShear[i * 2 + 1];
        shearA[i] = a;
        shearB[i] = b;
        const dx = spec.positions[b * 3] - spec.positions[a * 3];
        const dy = spec.positions[b * 3 + 1] - spec.positions[a * 3 + 1];
        const dz = spec.positions[b * 3 + 2] - spec.positions[a * 3 + 2];
        shearRest[i] = Math.max(0.002, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }

      // Automatic isometric dihedral hinges from triangle mesh connectivity!
      const hinges = extractDihedralHinges(spec.indices, pos, spec.preservePleatAngles ?? 0);

      // Base vertex RGB + live AO-modulated vertex color buffer
      const baseRGB = new Float32Array(vertexCount * 3);
      const colorArr = new Float32Array(vertexCount * 3);
      const usePatternTex = Boolean(spec.pattern && spec.pattern !== 'plain');
      const hasPerVertSlot =
        !usePatternTex && Boolean(spec.vertexColorSlots && spec.vertexColorSlots.length === vertexCount);
      for (let i = 0; i < vertexCount; i++) {
        if (usePatternTex) {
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

      const weave: FabricWeaveType = spec.weave ?? 'cotton';
      const normalMap = getFabricNormalMap(weave);
      const roughnessMap = getFabricRoughnessMap(weave);
      const patternMap =
        usePatternTex && spec.pattern
          ? getGarmentPatternTexture(spec.pattern, palette, isStudioNeutral)
          : null;

      const material = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#ffffff'),
        map: patternMap,
        normalMap,
        normalScale: new THREE.Vector2(weave === 'silk' ? 0.20 : 0.36, weave === 'silk' ? 0.20 : 0.36),
        roughnessMap,
        vertexColors: true,
        roughness: THREE.MathUtils.lerp(0.90, 0.72, creases),
        metalness: 0.0,
        sheen: weave === 'silk' || weave === 'brocade' ? 0.56 : 0.34,
        sheenRoughness: weave === 'silk' ? 0.52 : 0.80,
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

      const layer = spec.layer ?? 1;
      const defaultOffset = layer === 0 ? 0.0048 : layer === 1 ? 0.0062 : 0.0105;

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
        avgEdgeLen,
        stretchA,
        stretchB,
        stretchRest,
        stretchInitRest,
        stretchTargetRest,
        shearA,
        shearB,
        shearRest,
        hingeCount: hinges.count,
        hinge0: hinges.h0,
        hinge1: hinges.h1,
        hinge2: hinges.h2,
        hinge3: hinges.h3,
        hingeRestAngle: hinges.restAngle,
        triIndices: new Uint32Array(spec.indices),
        attachments: spec.attachments,
        boneTransport: spec.boneTransport,
        stiffnessScale: spec.stiffnessScale ?? 1.0,
        windScale: spec.windScale ?? 1.0,
        layer,
        skinOffset: spec.skinOffset ?? defaultOffset,
        friction: spec.friction ?? 0.56,
        ignoreTags: new Set(spec.ignoreColliderTags ?? []),
      });
    }

    // Build cross-panel seam stitch constraints (1-to-1 shoulder seams, armholes, side seams, buttons!)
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
            restLen: st.restLen ?? 0.002,
            compliance: st.compliance ?? 1e-6,
          });
        }
      }
    }

    this.updateFoldCavityShading(creases);
    this.rebuildRigidMeshes(landmarks);
  }

  /**
   * Smooth progressive gravity draping pass on garment load/redrape:
   * ramps tailoring ease shrink smoothly from 0 -> 1 over the first 20 frames
   * while settling under gravity and Coulomb skin friction so garments wrap
   * naturally over shoulders, bust, waist, arms, and hips immediately on frame 1.
   */
  public warmupDrape(
    landmarks: RigLandmarks,
    bodyColliders: BodyCollider[],
    stiffness: number,
    creases: number,
    wind: WindSettings,
    surfaceCollider?: SkinnedBodyCollider,
    frames = 46,
  ) {
    const calmWind: WindSettings = { ...wind, freeze: false, speed: Math.min(wind.speed, 0.15) };
    const rampFrames = Math.min(18, Math.floor(frames * 0.45));

    for (let f = 0; f < frames; f++) {
      const shrinkT = Math.min(1, (f + 1) / Math.max(1, rampFrames));
      for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
        const p = this.panels[pIdx];
        const sLen = p.stretchRest.length;
        for (let i = 0; i < sLen; i++) {
          p.stretchRest[i] =
            p.stretchInitRest[i] + (p.stretchTargetRest[i] - p.stretchInitRest[i]) * shrinkT;
        }
      }
      // Extra damping in early settling frames absorbs initial drop energy cleanly
      const extraDamp = f < frames * 0.5 ? 0.94 : 0.972;
      this.stepInternal(
        1 / 60,
        landmarks,
        bodyColliders,
        stiffness,
        creases,
        calmWind,
        6,
        surfaceCollider,
        extraDamp,
      );
    }

    // Ensure final target rest lengths & calm velocity after settling
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      p.stretchRest.set(p.stretchTargetRest);
      // Damp residual warmup bounce velocity gently
      for (let i = 0; i < p.pos.length; i++) {
        p.prevPos[i] = p.pos[i] - (p.pos[i] - p.prevPos[i]) * 0.35;
      }
    }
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
      p.material.roughness = THREE.MathUtils.lerp(0.90, 0.72, creases);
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

  /** Apply hard seam pins (strength >= 0.99) with smooth substep frame interpolation */
  private applyHardAttachments(
    attachments: VertexAttachment[],
    prevFrames: Record<BoneFrameId, FrameTransform>,
    currFrames: Record<BoneFrameId, FrameTransform>,
    pos: Float32Array,
    prevPos: Float32Array,
    alpha: number,
    hardSnapAll: boolean,
  ) {
    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      if (!hardSnapAll && att.strength < 0.99) continue;

      const fA0 = prevFrames[att.frameA];
      const fA1 = currFrames[att.frameA];
      _interpPos.copy(fA0.pos).lerp(fA1.pos, alpha);
      _interpQuat.copy(fA0.quat).slerp(fA1.quat, alpha);
      _vA.set(att.offsetA[0], att.offsetA[1], att.offsetA[2]).applyQuaternion(_interpQuat).add(_interpPos);

      if (att.frameB && att.offsetB && att.blendB !== undefined) {
        const fB0 = prevFrames[att.frameB];
        const fB1 = currFrames[att.frameB];
        _interpPos.copy(fB0.pos).lerp(fB1.pos, alpha);
        _interpQuat.copy(fB0.quat).slerp(fB1.quat, alpha);
        _vB.set(att.offsetB[0], att.offsetB[1], att.offsetB[2]).applyQuaternion(_interpQuat).add(_interpPos);
        _vA.lerp(_vB, att.blendB);
      }

      const idx3 = att.vertexIndex * 3;
      pos[idx3] = _vA.x;
      pos[idx3 + 1] = _vA.y;
      pos[idx3 + 2] = _vA.z;
      if (hardSnapAll) {
        prevPos[idx3] = _vA.x;
        prevPos[idx3 + 1] = _vA.y;
        prevPos[idx3 + 2] = _vA.z;
      }
    }
  }

  /** Apply soft compliant tailoring tethers ONCE per substep (substep-normalized so cloth NEVER freezes!) */
  private applySoftAttachments(
    attachments: VertexAttachment[],
    prevFrames: Record<BoneFrameId, FrameTransform>,
    currFrames: Record<BoneFrameId, FrameTransform>,
    pos: Float32Array,
    alpha: number,
    substeps: number,
  ) {
    const invSub = 1 / substeps;
    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      if (att.strength >= 0.99) continue;

      const fA0 = prevFrames[att.frameA];
      const fA1 = currFrames[att.frameA];
      _interpPos.copy(fA0.pos).lerp(fA1.pos, alpha);
      _interpQuat.copy(fA0.quat).slerp(fA1.quat, alpha);
      _vA.set(att.offsetA[0], att.offsetA[1], att.offsetA[2]).applyQuaternion(_interpQuat).add(_interpPos);

      if (att.frameB && att.offsetB && att.blendB !== undefined) {
        const fB0 = prevFrames[att.frameB];
        const fB1 = currFrames[att.frameB];
        _interpPos.copy(fB0.pos).lerp(fB1.pos, alpha);
        _interpQuat.copy(fB0.quat).slerp(fB1.quat, alpha);
        _vB.set(att.offsetB[0], att.offsetB[1], att.offsetB[2]).applyQuaternion(_interpQuat).add(_interpPos);
        _vA.lerp(_vB, att.blendB);
      }

      const idx3 = att.vertexIndex * 3;
      // Substep-independent compliant relaxation (never locks cloth rigidly!)
      const s = 1 - Math.pow(1 - Math.min(0.95, att.strength), invSub);
      pos[idx3] += (_vA.x - pos[idx3]) * s;
      pos[idx3 + 1] += (_vA.y - pos[idx3 + 1]) * s;
      pos[idx3 + 2] += (_vA.z - pos[idx3 + 2]) * s;
    }
  }

  /**
   * Scale-invariant studio fold-valley ambient occlusion from dimensionless mean curvature.
   * Dividing Laplacian by local average edge length ensures uniform, clean sculptural fold
   * depth across dense shoulders/elbows and broader skirts without patchy darkening.
   */
  private updateFoldCavityShading(creases: number) {
    const cavityStrength = 0.64 + creases * 0.66;
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      const n = p.vertexCount;
      const pos = p.pos;
      const lap = p.lapSum;
      const cnt = p.lapCount;
      const avgLen = p.avgEdgeLen;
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
        if (c >= 3) {
          const invC = 1 / c;
          const invL = 1 / avgLen[i];
          const lx = (lap[i3] * invC - pos[i3]) * invL;
          const ly = (lap[i3 + 1] * invC - pos[i3 + 1]) * invL;
          const lz = (lap[i3 + 2] * invC - pos[i3 + 2]) * invL;
          const curv = lx * normArr[i3] + ly * normArr[i3 + 1] + lz * normArr[i3 + 2];
          if (curv > 0.018) {
            shade = Math.max(0.68, 1.0 - (curv - 0.018) * cavityStrength);
          } else if (curv < -0.018) {
            shade = Math.min(1.045, 1.0 - (curv + 0.018) * cavityStrength * 0.16);
          }
        }
        col[i3] = Math.min(1, base[i3] * shade);
        col[i3 + 1] = Math.min(1, base[i3 + 1] * shade);
        col[i3 + 2] = Math.min(1, base[i3 + 2] * shade);
      }

      (p.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  /**
   * Detect which bones moved this frame (zero work when stationary!)
   */
  private detectMovedBones(
    prevFrames: Record<BoneFrameId, FrameTransform>,
    currFrames: Record<BoneFrameId, FrameTransform>,
  ): boolean {
    let anyMoved = false;
    for (let k = 0; k < BONE_FRAME_COUNT; k++) {
      const id = BONE_FRAME_ORDER[k];
      const f0 = prevFrames[id];
      const f1 = currFrames[id];
      const dx = f1.pos.x - f0.pos.x;
      const dy = f1.pos.y - f0.pos.y;
      const dz = f1.pos.z - f0.pos.z;
      const dPosSq = dx * dx + dy * dy + dz * dz;
      const qDot = Math.abs(
        f0.quat.x * f1.quat.x +
          f0.quat.y * f1.quat.y +
          f0.quat.z * f1.quat.z +
          f0.quat.w * f1.quat.w,
      );
      if (dPosSq > 1e-10 || qDot < 0.9999995) {
        this.boneMoved[k] = 1;
        anyMoved = true;
      } else {
        this.boneMoved[k] = 0;
      }
    }
    return anyMoved;
  }

  /**
   * Precompute per-bone rigid substep delta transform T(t0 -> t1):
   * x' = pb + dR * (x - pa), where dR = R(qb * inv(qa)).
   */
  private precomputeSubstepBoneDeltas(
    prevFrames: Record<BoneFrameId, FrameTransform>,
    currFrames: Record<BoneFrameId, FrameTransform>,
    alpha0: number,
    alpha1: number,
  ) {
    for (let k = 0; k < BONE_FRAME_COUNT; k++) {
      if (this.boneMoved[k] === 0) continue;
      const id = BONE_FRAME_ORDER[k];
      const f0 = prevFrames[id];
      const f1 = currFrames[id];

      _pa.copy(f0.pos).lerp(f1.pos, alpha0);
      _pb.copy(f0.pos).lerp(f1.pos, alpha1);
      _qa.copy(f0.quat).slerp(f1.quat, alpha0);
      _qb.copy(f0.quat).slerp(f1.quat, alpha1);

      // dq = qb * conj(qa) (both are unit quaternions)
      const ax = -_qa.x, ay = -_qa.y, az = -_qa.z, aw = _qa.w;
      const bx = _qb.x, by = _qb.y, bz = _qb.z, bw = _qb.w;
      const qx = bw * ax + bx * aw + by * az - bz * ay;
      const qy = bw * ay - bx * az + by * aw + bz * ax;
      const qz = bw * az + bx * ay - by * ax + bz * aw;
      const qw = bw * aw - bx * ax - by * ay - bz * az;

      const xx = qx * qx, yy = qy * qy, zz = qz * qz;
      const xy = qx * qy, xz = qx * qz, yz = qy * qz;
      const wx = qw * qx, wy = qw * qy, wz = qw * qz;

      const k3 = k * 3;
      this.bonePrevP[k3] = _pa.x;
      this.bonePrevP[k3 + 1] = _pa.y;
      this.bonePrevP[k3 + 2] = _pa.z;
      this.boneCurrP[k3] = _pb.x;
      this.boneCurrP[k3 + 1] = _pb.y;
      this.boneCurrP[k3 + 2] = _pb.z;

      const m = k * 9;
      this.boneRotM[m] = 1 - 2 * (yy + zz);
      this.boneRotM[m + 1] = 2 * (xy - wz);
      this.boneRotM[m + 2] = 2 * (xz + wy);
      this.boneRotM[m + 3] = 2 * (xy + wz);
      this.boneRotM[m + 4] = 1 - 2 * (xx + zz);
      this.boneRotM[m + 5] = 2 * (yz - wx);
      this.boneRotM[m + 6] = 2 * (xz - wy);
      this.boneRotM[m + 7] = 2 * (yz + wx);
      this.boneRotM[m + 8] = 1 - 2 * (xx + yy);
    }
  }

  /**
   * Smoothly advect cloth vertices with moving limbs/torso for this substep (only called when bones move!).
   * Shifts both pos and 90% of prevPos so sleeves/trousers ride naturally with rapid 150° joint swings
   * with zero tunneling, while retaining subtle realistic secondary swing inertia and zero static force!
   */
  private applyBoneTransport(p: RuntimePanel) {
    const bt = p.boneTransport;
    if (!bt) return;
    const pos = p.pos;
    const prev = p.prevPos;
    const invMass = p.invMass;
    const frameA = bt.frameA;
    const frameB = bt.frameB;
    const blendB = bt.blendB;
    const follow = bt.follow;
    const prevP = this.bonePrevP;
    const currP = this.boneCurrP;
    const rotM = this.boneRotM;
    const moved = this.boneMoved;
    const n = p.vertexCount;

    for (let i = 0; i < n; i++) {
      if (invMass[i] === 0) continue;
      const f = follow[i];
      if (f <= 0.001) continue;

      const kA = frameA[i];
      const kB = frameB[i];
      const mA = moved[kA];
      const b = blendB[i];
      const mB = b > 0.001 ? moved[kB] : 0;
      if (mA === 0 && mB === 0) continue;

      const i3 = i * 3;
      const x = pos[i3];
      const y = pos[i3 + 1];
      const z = pos[i3 + 2];

      let dxA = 0, dyA = 0, dzA = 0;
      if (mA !== 0) {
        const p3 = kA * 3;
        const m9 = kA * 9;
        const rx = x - prevP[p3];
        const ry = y - prevP[p3 + 1];
        const rz = z - prevP[p3 + 2];
        dxA = currP[p3] + rotM[m9] * rx + rotM[m9 + 1] * ry + rotM[m9 + 2] * rz - x;
        dyA = currP[p3 + 1] + rotM[m9 + 3] * rx + rotM[m9 + 4] * ry + rotM[m9 + 5] * rz - y;
        dzA = currP[p3 + 2] + rotM[m9 + 6] * rx + rotM[m9 + 7] * ry + rotM[m9 + 8] * rz - z;
      }

      let dx = dxA, dy = dyA, dz = dzA;
      if (b > 0.001) {
        let dxB = 0, dyB = 0, dzB = 0;
        if (mB !== 0) {
          const p3 = kB * 3;
          const m9 = kB * 9;
          const rx = x - prevP[p3];
          const ry = y - prevP[p3 + 1];
          const rz = z - prevP[p3 + 2];
          dxB = currP[p3] + rotM[m9] * rx + rotM[m9 + 1] * ry + rotM[m9 + 2] * rz - x;
          dyB = currP[p3 + 1] + rotM[m9 + 3] * rx + rotM[m9 + 4] * ry + rotM[m9 + 5] * rz - y;
          dzB = currP[p3 + 2] + rotM[m9 + 6] * rx + rotM[m9 + 7] * ry + rotM[m9 + 8] * rz - z;
        }
        dx = dxA + (dxB - dxA) * b;
        dy = dyA + (dyB - dyA) * b;
        dz = dzA + (dzB - dzA) * b;
      }

      const sx = dx * f;
      const sy = dy * f;
      const sz = dz * f;
      pos[i3] = x + sx;
      pos[i3 + 1] = y + sy;
      pos[i3 + 2] = z + sz;
      prev[i3] += sx;
      prev[i3 + 1] += sy;
      prev[i3 + 2] += sz;
    }
  }

  public step(
    dt: number,
    landmarks: RigLandmarks,
    bodyColliders: BodyCollider[],
    stiffness: number,
    creases: number,
    wind: WindSettings,
    substeps = 6,
    surfaceCollider?: SkinnedBodyCollider,
  ) {
    this.stepInternal(dt, landmarks, bodyColliders, stiffness, creases, wind, substeps, surfaceCollider);
  }

  private stepInternal(
    dt: number,
    landmarks: RigLandmarks,
    bodyColliders: BodyCollider[],
    stiffness: number,
    creases: number,
    wind: WindSettings,
    substeps: number,
    surfaceCollider?: SkinnedBodyCollider,
    dampingOverride?: number,
  ) {
    if (wind.freeze && !this.grabState) {
      return;
    }

    const clampedDt = Math.min(dt, 1 / 30);
    const subDt = clampedDt / substeps;
    const subDt2 = subDt * subDt;
    const invSubDt = 1 / subDt;
    const invSubDt2 = 1 / subDt2;

    const currFrames = computeFrameMap(landmarks);
    const prevFrames = this.prevFrames ?? currFrames;
    const extraColliders = this.extraCollidersFn ? this.extraCollidersFn(landmarks) : [];
    const anyBoneMoved = this.detectMovedBones(prevFrames, currFrames);

    this.simTime += clampedDt;

    _windVec.set(0, 0, 0);
    const hasWind = wind.speed > 0.01;
    if (hasWind) {
      const mag = wind.speed * 1.95;
      switch (wind.direction) {
        case 'front':
          _windVec.set(0, 0.08 * mag, -mag);
          break;
        case 'back':
          _windVec.set(0, 0.08 * mag, mag);
          break;
        case 'left':
          _windVec.set(-mag, 0.08 * mag, 0);
          break;
        case 'right':
          _windVec.set(mag, 0.08 * mag, 0);
          break;
      }
    }

    // Physical XPBD compliances:
    // - Structural warp/weft: nearly inextensible woven cloth (zero rubbery elastic sag!)
    // - Diagonal bias shear: moderate compliance for organic 3D body wrapping!
    // - Dihedral bending: calibrated for alternating 2nd-substep evaluation (liquid silk -> crisp wool/pleats!)
    const stretchCompliance = 3.5e-7;
    const baseShearCompliance = THREE.MathUtils.lerp(4.5e-5, 1.0e-5, (stiffness + 2) / 4);
    const baseBendCompliance = Math.pow(10, -0.05 - stiffness * 0.55);
    const alphaStretch = stretchCompliance * invSubDt2;
    const bendInvDt2 = invSubDt2 * 0.55;
    const gravity = -9.8;
    const damping =
      dampingOverride ?? THREE.MathUtils.lerp(0.990, 0.978, (stiffness + 2) / 4);

    // Check if multi-layer garment needs outer-over-inner separation
    let maxLayer = 0;
    for (let i = 0; i < this.panels.length; i++) {
      if (this.panels[i].layer > maxLayer) maxLayer = this.panels[i].layer;
    }
    const hasMultiLayer = maxLayer > 0 && this.panels.length > 1;

    for (let s = 0; s < substeps; s++) {
      const subAlpha0 = s / substeps;
      const subAlpha = (s + 1) / substeps;
      const subDeltaAlpha = 1 / substeps;
      const runAero = (s & 1) === 0;
      const runBend = (s & 1) === 1;
      const rev = (s & 1) === 1;

      if (anyBoneMoved) {
        this.precomputeSubstepBoneDeltas(prevFrames, currFrames, subAlpha0, subAlpha);
      }

      // 1. Bone-Delta Advection + Verlet Integration + Aerodynamic Drag/Wind + Grab + XPBD Constraints
      for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
        const p = this.panels[pIdx];
        const pos = p.pos;
        const prev = p.prevPos;
        const invMass = p.invMass;
        const n = p.vertexCount;

        // 1a-0. Incremental pose-delta advection (ONLY runs when bones move — 0 force when still!)
        if (anyBoneMoved && p.boneTransport) {
          this.applyBoneTransport(p);
        }

        // 1a. Gravity & inertia integration
        for (let i = 0; i < n; i++) {
          if (invMass[i] === 0) continue;
          const i3 = i * 3;
          const x = pos[i3];
          const y = pos[i3 + 1];
          const z = pos[i3 + 2];

          let vx = (x - prev[i3]) * damping;
          let vy = (y - prev[i3 + 1]) * damping;
          let vz = (z - prev[i3 + 2]) * damping;

          // Safety velocity cap (prevents instability during abrupt drags)
          const speedSq = vx * vx + vy * vy + vz * vz;
          if (speedSq > 0.0014) {
            const scale = 0.037 / Math.sqrt(speedSq);
            vx *= scale;
            vy *= scale;
            vz *= scale;
          }

          prev[i3] = x;
          prev[i3 + 1] = y;
          prev[i3 + 2] = z;

          pos[i3] = x + vx;
          pos[i3 + 1] = y + vy + gravity * subDt2;
          pos[i3 + 2] = z + vz;
        }

        // 1b. Aerodynamic per-triangle air drag & normal-driven wind pressure (every 2nd substep with 2x impulse!)
        if (runAero) {
          const tris = p.triIndices;
          const triCount = tris.length / 3;
          const windMul = hasWind ? p.windScale : 0;
          const airDragCoeff = 2.4;
          const windPressCoeff = 9.5;
          const wxBase = _windVec.x * windMul;
          const wyBase = _windVec.y * windMul;
          const wzBase = _windVec.z * windMul;
          const aeroDt2 = subDt2 * 2.0;
          const invSubDtThird = invSubDt * 0.3333333;

          for (let t = 0; t < triCount; t++) {
            const t3 = t * 3;
            const a = tris[t3];
            const b = tris[t3 + 1];
            const c = tris[t3 + 2];
            const wA = invMass[a], wB = invMass[b], wC = invMass[c];
            if (wA + wB + wC === 0) continue;

            const a3 = a * 3, b3 = b * 3, c3 = c * 3;
            const ax = pos[a3], ay = pos[a3 + 1], az = pos[a3 + 2];
            const bx = pos[b3], by = pos[b3 + 1], bz = pos[b3 + 2];
            const cx = pos[c3], cy = pos[c3 + 1], cz = pos[c3 + 2];

            const abx = bx - ax, aby = by - ay, abz = bz - az;
            const acx = cx - ax, acy = cy - ay, acz = cz - az;
            const crx = aby * acz - abz * acy;
            const cry = abz * acx - abx * acz;
            const crz = abx * acy - aby * acx;
            const twiceArea = Math.sqrt(crx * crx + cry * cry + crz * crz);
            if (twiceArea < 1e-8) continue;

            const inv2A = 1 / twiceArea;
            const nx = crx * inv2A, ny = cry * inv2A, nz = crz * inv2A;

            // Triangle center velocity
            const vx = ((ax - prev[a3]) + (bx - prev[b3]) + (cx - prev[c3])) * invSubDtThird;
            const vy = ((ay - prev[a3 + 1]) + (by - prev[b3 + 1]) + (cy - prev[c3 + 1])) * invSubDtThird;
            const vz = ((az - prev[a3 + 2]) + (bz - prev[b3 + 2]) + (cz - prev[c3 + 2])) * invSubDtThird;

            let rvx = vx;
            let rvy = vy;
            let rvz = vz;
            if (windMul > 0) {
              const my = (ay + by + cy) * 0.333;
              const mx = (ax + bx + cx) * 0.333;
              const mz = (az + bz + cz) * 0.333;
              const gust =
                0.78 +
                0.34 * Math.sin(this.simTime * 3.4 + my * 5.2 + mx * 4.1) +
                0.20 * Math.cos(this.simTime * 6.1 - mz * 6.0 + mx * 3.5);
              const turb = 0.22 * wind.speed * Math.sin(this.simTime * 7.5 + my * 9.0 + mx * 7.0);
              rvx -= wxBase * gust + turb * 0.3;
              rvy -= wyBase * gust;
              rvz -= wzBase * gust + turb * 0.3;
            }

            const vDotN = rvx * nx + rvy * ny + rvz * nz;
            const coeff = windMul > 0 ? windPressCoeff : airDragCoeff;
            const impulse = -coeff * (twiceArea * 0.5) * vDotN * aeroDt2 * 0.3333;
            const clampedImp = Math.max(-0.009, Math.min(0.009, impulse));
            const ix = nx * clampedImp;
            const iy = ny * clampedImp;
            const iz = nz * clampedImp;

            if (wA > 0) { pos[a3] += ix; pos[a3 + 1] += iy; pos[a3 + 2] += iz; }
            if (wB > 0) { pos[b3] += ix; pos[b3 + 1] += iy; pos[b3 + 2] += iz; }
            if (wC > 0) { pos[c3] += ix; pos[c3 + 1] += iy; pos[c3 + 2] += iz; }
          }
        }

        // 1c. Hard pins + gentle substep-normalized soft tailoring stays
        this.applyHardAttachments(p.attachments, prevFrames, currFrames, pos, prev, subAlpha, false);
        this.applySoftAttachments(p.attachments, prevFrames, currFrames, pos, subAlpha, substeps);

        // 1d. Interactive Pull Fabric grab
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
            const w = grabbed.weight * 0.45;
            pos[i3] += (gx - pos[i3]) * w;
            pos[i3 + 1] += (gy - pos[i3 + 1]) * w;
            pos[i3 + 2] += (gz - pos[i3 + 2]) * w;
          }
        }

        // 1e. Structural Warp/Weft Stretch Constraints (nearly inextensible woven threads!)
        // Alternate traversal direction on odd/even substeps (symmetric Gauss-Seidel -> zero directional bias!)
        const sLen = p.stretchA.length;
        for (let k = 0; k < sLen; k++) {
          const e = rev ? sLen - 1 - k : k;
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

        // 1f. Anisotropic Bias Shear Constraints (allows organic 3D wrapping around shoulders & waist!)
        const alphaShear = (baseShearCompliance / Math.sqrt(p.stiffnessScale)) * invSubDt2;
        const shLen = p.shearA.length;
        for (let k = 0; k < shLen; k++) {
          const e = rev ? shLen - 1 - k : k;
          const a = p.shearA[e];
          const b = p.shearB[e];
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

          const diff = (dist - p.shearRest[e]) / (dist * (wSum + alphaShear));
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

        // 1g. True Isometric Dihedral Angle Bending Constraints (every 2nd substep for 2x speedup!)
        if (runBend) {
          const panelBendAlpha =
            (baseBendCompliance / Math.max(0.25, p.stiffnessScale)) * bendInvDt2;
          this.solveDihedralBending(p, panelBendAlpha, creases, ((s >> 1) & 1) === 1);
        }
      }

      // 2. Cross-Panel Seam Stitches (1-to-1 welded shoulder seams, armhole-to-sleeve seams, buttons!)
      for (let iter = 0; iter < 2; iter++) {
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

          const alphaSt = st.compliance * invSubDt2;
          const diff = (dist - st.restLen) / (dist * (wSum + alphaSt));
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
      }

      // 3. Multi-Layer Outer-over-Inner Cloth Separation (every 2nd substep for speed!)
      if (hasMultiLayer && runBend) {
        this.resolveLayerSeparation();
      }

      // 4. Enforce hard pins, then EXACT posed skinned body surface collision + Coulomb friction!
      for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
        const p = this.panels[pIdx];
        this.applyHardAttachments(p.attachments, prevFrames, currFrames, p.pos, p.prevPos, subAlpha, false);
        if (surfaceCollider) {
          surfaceCollider.resolvePanel(
            p.pos,
            p.prevPos,
            p.invMass,
            p.vertexCount,
            p.skinOffset,
            bodyColliders,
            extraColliders,
            p.ignoreTags,
            p.friction,
            subAlpha,
            subDeltaAlpha,
          );
        } else {
          this.resolvePrimitiveCollisions(
            p.pos,
            p.prevPos,
            p.invMass,
            p.vertexCount,
            extraColliders.length > 0 ? [...bodyColliders, ...extraColliders] : bodyColliders,
            p.ignoreTags,
            p.friction,
          );
        }
      }
    }

    this.prevFrames = currFrames;

    // Update GPU buffers, smooth normals, and scale-invariant fold-valley shading
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      (p.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      p.geometry.computeVertexNormals();
    }
    this.updateFoldCavityShading(creases);
  }

  /**
   * Exact XPBD Bridson/Müller isometric dihedral angle bending solver:
   * pure out-of-plane hinge bending with zero in-plane locking, so fabric buckles
   * naturally into crisp tension & compression folds, and pleated garments hold sharp creases!
   */
  private solveDihedralBending(
    p: RuntimePanel,
    baseAlpha: number,
    creases: number,
    reverse: boolean,
  ) {
    const pos = p.pos;
    const invMass = p.invMass;
    const count = p.hingeCount;
    const h0 = p.hinge0;
    const h1 = p.hinge1;
    const h2 = p.hinge2;
    const h3 = p.hinge3;
    const restArr = p.hingeRestAngle;

    for (let k = 0; k < count; k++) {
      const i = reverse ? count - 1 - k : k;
      const v0 = h0[i], v1 = h1[i], v2 = h2[i], v3 = h3[i];
      const w0 = invMass[v0], w1 = invMass[v1], w2 = invMass[v2], w3 = invMass[v3];
      if (w0 + w1 + w2 + w3 === 0) continue;

      const i0 = v0 * 3, i1 = v1 * 3, i2 = v2 * 3, i3 = v3 * 3;
      const x0 = pos[i0], y0 = pos[i0 + 1], z0 = pos[i0 + 2];
      const ex = pos[i1] - x0, ey = pos[i1 + 1] - y0, ez = pos[i1 + 2] - z0;
      const eLenSq = ex * ex + ey * ey + ez * ez;
      if (eLenSq < 1e-10) continue;
      const eLen = Math.sqrt(eLenSq);
      const invELen = 1 / eLen;

      const p2x = pos[i2] - x0, p2y = pos[i2 + 1] - y0, p2z = pos[i2 + 2] - z0;
      const p3x = pos[i3] - x0, p3y = pos[i3 + 1] - y0, p3z = pos[i3 + 2] - z0;

      // n1 = e x p20
      const n1x = ey * p2z - ez * p2y;
      const n1y = ez * p2x - ex * p2z;
      const n1z = ex * p2y - ey * p2x;
      const l1Sq = n1x * n1x + n1y * n1y + n1z * n1z;

      // n2 = p30 x e
      const n2x = p3y * ez - p3z * ey;
      const n2y = p3z * ex - p3x * ez;
      const n2z = p3x * ey - p3y * ex;
      const l2Sq = n2x * n2x + n2y * n2y + n2z * n2z;

      if (l1Sq < 1e-14 || l2Sq < 1e-14) continue;

      const invL1 = 1 / Math.sqrt(l1Sq);
      const invL2 = 1 / Math.sqrt(l2Sq);
      const u1x = n1x * invL1, u1y = n1y * invL1, u1z = n1z * invL1;
      const u2x = n2x * invL2, u2y = n2y * invL2, u2z = n2z * invL2;

      let cosPhi = u1x * u2x + u1y * u2y + u1z * u2z;
      if (cosPhi > 1) cosPhi = 1;
      else if (cosPhi < -1) cosPhi = -1;

      const cx = u1y * u2z - u1z * u2y;
      const cy = u1z * u2x - u1x * u2z;
      const cz = u1x * u2y - u1y * u2x;
      const sinPhi = (cx * ex + cy * ey + cz * ez) * invELen;
      const phi = Math.atan2(sinPhi, cosPhi);

      const C = phi - restArr[i];
      if (Math.abs(C) < 1e-4) continue;

      // Exact rigid-body-invariant gradients of signed dihedral angle
      const s2 = -eLen * invL1;
      const s3 = -eLen * invL2;
      const q2x = u1x * s2, q2y = u1y * s2, q2z = u1z * s2;
      const q3x = u2x * s3, q3y = u2y * s3, q3z = u2z * s3;

      const invELenSq = 1 / eLenSq;
      const u2 = (p2x * ex + p2y * ey + p2z * ez) * invELenSq;
      const u3 = (p3x * ex + p3y * ey + p3z * ez) * invELenSq;

      const q1x = -u2 * q2x - u3 * q3x;
      const q1y = -u2 * q2y - u3 * q3y;
      const q1z = -u2 * q2z - u3 * q3z;

      const q0x = -(q1x + q2x + q3x);
      const q0y = -(q1y + q2y + q3y);
      const q0z = -(q1z + q2z + q3z);

      const sumWGradSq =
        w0 * (q0x * q0x + q0y * q0y + q0z * q0z) +
        w1 * (q1x * q1x + q1y * q1y + q1z * q1z) +
        w2 * (q2x * q2x + q2y * q2y + q2z * q2z) +
        w3 * (q3x * q3x + q3y * q3y + q3z * q3z);

      if (sumWGradSq < 1e-10) continue;

      // Nonlinear "Creases" slider (Round -> Sharp): high crease softens bending specifically at sharp fold ridges!
      const isPleat = Math.abs(restArr[i]) > 0.15;
      const effAlpha = isPleat
        ? baseAlpha * 0.22
        : baseAlpha * (1 + creases * 4.5 * Math.abs(phi));

      // Gentle clamped XPBD angle correction (prevents overshooting on sharp folds)
      const lambda = -C / (sumWGradSq + effAlpha);
      const maxStep = 0.006;

      if (w0 > 0) {
        const l0 = lambda * w0;
        pos[i0] += Math.max(-maxStep, Math.min(maxStep, q0x * l0));
        pos[i0 + 1] += Math.max(-maxStep, Math.min(maxStep, q0y * l0));
        pos[i0 + 2] += Math.max(-maxStep, Math.min(maxStep, q0z * l0));
      }
      if (w1 > 0) {
        const l1w = lambda * w1;
        pos[i1] += Math.max(-maxStep, Math.min(maxStep, q1x * l1w));
        pos[i1 + 1] += Math.max(-maxStep, Math.min(maxStep, q1y * l1w));
        pos[i1 + 2] += Math.max(-maxStep, Math.min(maxStep, q1z * l1w));
      }
      if (w2 > 0) {
        const l2w = lambda * w2;
        pos[i2] += Math.max(-maxStep, Math.min(maxStep, q2x * l2w));
        pos[i2 + 1] += Math.max(-maxStep, Math.min(maxStep, q2y * l2w));
        pos[i2 + 2] += Math.max(-maxStep, Math.min(maxStep, q2z * l2w));
      }
      if (w3 > 0) {
        const l3w = lambda * w3;
        pos[i3] += Math.max(-maxStep, Math.min(maxStep, q3x * l3w));
        pos[i3 + 1] += Math.max(-maxStep, Math.min(maxStep, q3y * l3w));
        pos[i3 + 2] += Math.max(-maxStep, Math.min(maxStep, q3z * l3w));
      }
    }
  }

  /**
   * Fast spatial-hash inter-layer cloth separation so outer garments (Áo Dài tà, Nhật Bình robe,
   * Cloak, Hanbok Jeogori, Victorian overskirt) sit smoothly outside inner layers without ripples!
   * Resolves only the single closest inner neighbor per vertex so multiple neighbors never overshoot.
   */
  private resolveLayerSeparation() {
    const cellSize = 0.022;
    const invCS = 1 / cellSize;
    const hashMask = this.layerHashSize - 1;
    const head = this.layerCellHead;
    head.fill(-1);

    let totalInner = 0;
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      if (this.panels[pIdx].layer === 0) totalInner += this.panels[pIdx].vertexCount;
    }
    if (totalInner === 0) return;

    if (this.layerEntryPanel.length < totalInner) {
      const cap = Math.max(totalInner * 2, 8192);
      this.layerEntryPanel = new Int16Array(cap);
      this.layerEntryVert = new Int32Array(cap);
      this.layerEntryNext = new Int32Array(cap);
    }

    let entryCount = 0;
    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      if (p.layer !== 0) continue;
      const pos = p.pos;
      for (let i = 0; i < p.vertexCount; i++) {
        const i3 = i * 3;
        const gx = Math.floor(pos[i3] * invCS);
        const gy = Math.floor(pos[i3 + 1] * invCS);
        const gz = Math.floor(pos[i3 + 2] * invCS);
        const h = ((gx * 73856093) ^ (gy * 19349663) ^ (gz * 83492791)) & hashMask;
        const e = entryCount++;
        this.layerEntryPanel[e] = pIdx;
        this.layerEntryVert[e] = i;
        this.layerEntryNext[e] = head[h];
        head[h] = e;
      }
    }

    const minSep = 0.0085;
    const minSepSq = minSep * minSep;

    for (let pIdx = 0; pIdx < this.panels.length; pIdx++) {
      const p = this.panels[pIdx];
      if (p.layer === 0) continue;
      const pos = p.pos;
      const invMass = p.invMass;
      for (let i = 0; i < p.vertexCount; i++) {
        if (invMass[i] === 0) continue;
        const i3 = i * 3;
        const px = pos[i3], py = pos[i3 + 1], pz = pos[i3 + 2];
        const gx0 = Math.floor(px * invCS);
        const gy0 = Math.floor(py * invCS);
        const gz0 = Math.floor(pz * invCS);

        let bestD2 = minSepSq;
        let bestIx = 0, bestIy = 0, bestIz = 0;
        let found = false;

        for (let dz = -1; dz <= 1; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const h = (((gx0 + dx) * 73856093) ^ ((gy0 + dy) * 19349663) ^ ((gz0 + dz) * 83492791)) & hashMask;
              let e = head[h];
              while (e !== -1) {
                const ip = this.panels[this.layerEntryPanel[e]];
                const iv3 = this.layerEntryVert[e] * 3;
                e = this.layerEntryNext[e];

                const ix = ip.pos[iv3];
                const iy = ip.pos[iv3 + 1];
                const iz = ip.pos[iv3 + 2];
                const vx = px - ix;
                const vy = py - iy;
                const vz = pz - iz;
                const d2 = vx * vx + vy * vy + vz * vz;
                if (d2 < bestD2 && d2 > 1e-10) {
                  bestD2 = d2;
                  bestIx = ix;
                  bestIy = iy;
                  bestIz = iz;
                  found = true;
                }
              }
            }
          }
        }

        if (found) {
          const d = Math.sqrt(bestD2);
          const push = Math.min(0.005, (minSep - d) * 0.38);
          const radLen = Math.sqrt(bestIx * bestIx + bestIz * bestIz);
          if (radLen > 0.025) {
            const invR = push / radLen;
            pos[i3] += bestIx * invR;
            pos[i3 + 2] += bestIz * invR;
          } else {
            const invD = push / d;
            pos[i3] += (px - bestIx) * invD;
            pos[i3 + 1] += (py - bestIy) * invD;
            pos[i3 + 2] += (pz - bestIz) * invD;
          }
        }
      }
    }
  }

  /** Fallback primitive-only collision if no SkinnedBodyCollider is passed */
  private resolvePrimitiveCollisions(
    pos: Float32Array,
    prevPos: Float32Array,
    invMass: Float32Array,
    vertexCount: number,
    colliders: BodyCollider[],
    ignoreTags: Set<string>,
    friction: number,
  ) {
    const floorY = 0.008;
    const tmp1 = new THREE.Vector3();
    const tmp2 = new THREE.Vector3();

    for (let i = 0; i < vertexCount; i++) {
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
        } else if ((col.type === 'capsule' || col.type === 'taperedCapsule') && col.b) {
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
          const r =
            col.type === 'taperedCapsule' && col.rB !== undefined
              ? col.r + (col.rB - col.r) * t
              : col.r;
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

          tmp1.set(bdx, bdy, bdz).applyQuaternion(col.invQuat);
          const enx = tmp1.x / col.radii.x;
          const eny = tmp1.y / col.radii.y;
          const enz = tmp1.z / col.radii.z;
          const ellipDistSq = enx * enx + eny * eny + enz * enz;
          if (ellipDistSq < 1.0 && ellipDistSq > 1e-8) {
            const scale = 1.0 / Math.sqrt(ellipDistSq);
            tmp2.set(tmp1.x * scale, tmp1.y * scale, tmp1.z * scale).applyQuaternion(col.quat);
            px = col.a.x + tmp2.x;
            py = col.a.y + tmp2.y;
            pz = col.a.z + tmp2.z;
            collided = true;
          }
        }
      }

      if (collided && !isPinned) {
        prevPos[i3] += (px - prevPos[i3]) * friction * 0.6;
        prevPos[i3 + 1] += (py - prevPos[i3 + 1]) * friction * 0.6;
        prevPos[i3 + 2] += (pz - prevPos[i3 + 2]) * friction * 0.6;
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
    this.prevFrames = null;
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
