import * as THREE from 'three';
import { BodyCollider, RigLandmarks } from './mannequinRig';
import {
  BoneFrameId,
  BuiltGarment,
  ClothPanelSpec,
  SeamStitchSpec,
  VertexAttachment,
} from './clothSolver';
import { FabricWeaveType, PatternKey } from './fabricMaterials';
import { GarmentId, GarmentOptions } from '../types/simulator';

// ============================================================================
// Helper: Build structured grid panel with stretch, shear & 2-hop bend edges
// ============================================================================

interface GridBuilderResult {
  positions: number[];
  uvs: number[];
  indices: number[];
  invMasses: number[];
  stretchEdges: number[];
  bendEdges: number[];
  attachments: VertexAttachment[];
  rows: number;
  cols: number;
  closedU: boolean;
}

function createGridTopology(rows: number, cols: number, closedU: boolean) {
  const indices: number[] = [];
  const stretchEdges: number[] = [];
  const bendEdges: number[] = [];
  const stride = closedU ? cols : cols + 1;

  const idx = (r: number, c: number) => r * stride + (closedU ? ((c % cols) + cols) % cols : c);

  for (let r = 0; r < rows; r++) {
    const maxC = closedU ? cols : cols;
    for (let c = 0; c < maxC; c++) {
      const a = idx(r, c);
      const b = idx(r, c + 1);
      const d = idx(r + 1, c);
      const e = idx(r + 1, c + 1);

      indices.push(a, d, b);
      indices.push(b, d, e);

      // Horizontal & vertical structural edges
      stretchEdges.push(a, b);
      stretchEdges.push(a, d);
      // Shear diagonals
      stretchEdges.push(a, e);
      stretchEdges.push(b, d);
    }
    if (!closedU) {
      // Right boundary vertical edge
      stretchEdges.push(idx(r, cols), idx(r + 1, cols));
    }
  }
  // Bottom horizontal edges
  for (let c = 0; c < (closedU ? cols : cols); c++) {
    stretchEdges.push(idx(rows, c), idx(rows, c + 1));
  }

  // 2-hop bending edges
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < stride; c++) {
      // Horizontal 2-hop
      if (closedU || c + 2 < stride) {
        bendEdges.push(idx(r, c), idx(r, c + 2));
      }
      // Vertical 2-hop
      if (r + 2 <= rows) {
        bendEdges.push(idx(r, c), idx(r + 2, c));
      }
    }
  }

  return { indices, stretchEdges, bendEdges, stride };
}

/** Compute torso-relative world point at a given height y and angle theta (0 = front +Z, +PI/2 = left +X) */
function sampleTorsoPoint(
  L: RigLandmarks,
  y: number,
  theta: number,
  rx: number,
  rz: number,
  zBias = 0,
): THREE.Vector3 {
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  // Interpolate center X/Z smoothly between pelvis (0.89), waist (1.04), chest (1.26), neck (1.40)
  let cx = 0;
  let cz = 0;
  if (y >= L.waist.y) {
    const t = THREE.MathUtils.clamp((y - L.waist.y) / Math.max(0.05, L.neckBase.y - L.waist.y), 0, 1);
    cx = THREE.MathUtils.lerp(L.waist.x, L.neckBase.x, t);
    cz = THREE.MathUtils.lerp(L.waist.z, L.neckBase.z, t);
  } else {
    cx = L.pelvis.x;
    cz = L.pelvis.z;
  }
  return new THREE.Vector3(cx + rx * sinT, y, cz + rz * cosT + zBias);
}

/** Compute local offset of a world point relative to a bone frame */
function worldToBoneLocal(
  worldPos: THREE.Vector3,
  framePos: THREE.Vector3,
  frameQuat: THREE.Quaternion,
): [number, number, number] {
  const v = worldPos.clone().sub(framePos).applyQuaternion(frameQuat.clone().invert());
  return [v.x, v.y, v.z];
}

/** Attach a vertex on the upper shoulder/collar region so it dynamically tracks Neck + Left/Right Shoulder Position! */
function makeShoulderBlendedAttachment(
  vertexIndex: number,
  worldPos: THREE.Vector3,
  L: RigLandmarks,
  strength: number,
): VertexAttachment {
  const sinRatio = THREE.MathUtils.clamp((worldPos.x - L.neckBase.x) / Math.max(0.08, L.shoulderHalfWidth), -1, 1);
  const absSide = Math.abs(sinRatio);
  const isLeft = sinRatio >= 0;
  const shoulderFrame: BoneFrameId = isLeft ? 'leftShoulder' : 'rightShoulder';
  const shoulderPos = isLeft ? L.leftShoulder : L.rightShoulder;

  const offNeck = worldToBoneLocal(worldPos, L.neckBase, L.torsoQuat);
  const offShoulder = worldToBoneLocal(worldPos, shoulderPos, L.torsoQuat);

  return {
    vertexIndex,
    frameA: 'neck',
    offsetA: offNeck,
    frameB: shoulderFrame,
    offsetB: offShoulder,
    blendB: THREE.MathUtils.smoothstep(absSide, 0.15, 0.92),
    strength,
  };
}

// ============================================================================
// Reusable Parametric Cloth Builders
// ============================================================================

interface TubePanelOptions {
  id: string;
  colorSlot: ClothPanelSpec['colorSlot'];
  rows: number;
  cols: number;
  closedU: boolean;
  angleStart?: number;
  angleEnd?: number;
  yTop: number;
  yBottom: number;
  /** Return [rx, rz, yOffset, zBias] for normalized v (0=top, 1=bottom) and angle theta */
  profile: (v: number, theta: number) => [number, number, number?, number?];
  /** Pin/tether rule per (r, c, v, theta, worldPos) -> attachment or null */
  attachRule?: (
    r: number,
    c: number,
    v: number,
    theta: number,
    worldPos: THREE.Vector3,
    vertexIndex: number,
  ) => VertexAttachment | null;
  pinTopRow?: boolean;
  colorSlotFn?: (r: number, c: number, v: number, theta: number) => ClothPanelSpec['colorSlot'];
  weave?: FabricWeaveType;
  pattern?: PatternKey;
  stiffnessScale?: number;
  windScale?: number;
  ignoreColliderTags?: string[];
}

/** Auto-stitch the first row (top ring / armhole) of panelB to nearest vertices on panelA within maxDist */
function stitchTopRingToPanel(
  panelA: ClothPanelSpec,
  panelB: ClothPanelSpec,
  topRingCount: number,
  maxDist = 0.085,
): SeamStitchSpec[] {
  const stitches: SeamStitchSpec[] = [];
  const nA = panelA.positions.length / 3;
  const maxDistSq = maxDist * maxDist;

  for (let vb = 0; vb < topRingCount; vb++) {
    const bx = panelB.positions[vb * 3];
    const by = panelB.positions[vb * 3 + 1];
    const bz = panelB.positions[vb * 3 + 2];

    let bestVa = -1;
    let bestD2 = maxDistSq;
    for (let va = 0; va < nA; va++) {
      const dx = panelA.positions[va * 3] - bx;
      const dy = panelA.positions[va * 3 + 1] - by;
      const dz = panelA.positions[va * 3 + 2] - bz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestVa = va;
      }
    }
    if (bestVa >= 0) {
      stitches.push({
        panelA: panelA.id,
        vertexA: bestVa,
        panelB: panelB.id,
        vertexB: vb,
        restLen: Math.max(0.008, Math.sqrt(bestD2) * 0.92),
      });
    }
  }
  return stitches;
}

function buildTubePanel(L: RigLandmarks, opts: TubePanelOptions): ClothPanelSpec {
  // Automatically upgrade resolution for silky-smooth, fine-grained studio cloth folds!
  const rows = Math.round(opts.rows * 1.35);
  const cols = Math.round(opts.cols * 1.45);
  const { closedU } = opts;
  const { indices, stretchEdges, bendEdges, stride } = createGridTopology(rows, cols, closedU);

  const positions: number[] = [];
  const uvs: number[] = [];
  const invMasses: number[] = [];
  const attachments: VertexAttachment[] = [];
  const vertexColorSlots: Array<ClothPanelSpec['colorSlot']> | undefined = opts.colorSlotFn ? [] : undefined;

  const aStart = opts.angleStart ?? -Math.PI;
  const aEnd = opts.angleEnd ?? Math.PI;

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const baseY = THREE.MathUtils.lerp(opts.yTop, opts.yBottom, v);

    for (let c = 0; c < stride; c++) {
      const u = closedU ? c / cols : c / cols;
      const theta = closedU ? u * Math.PI * 2 : THREE.MathUtils.lerp(aStart, aEnd, u);
      const [rxRaw, rzRaw, yOff = 0, zBias = 0] = opts.profile(v, theta);
      // Subtle organic multi-harmonic drape seed so gravity buckles into natural cloth folds (never blocky facets!)
      const organicSeed =
        r > 1
          ? (Math.sin(theta * 7 + v * 4.2) * 0.0022 + Math.cos(theta * 13 - v * 2.8) * 0.0014) *
            Math.min(1, v * 2.2)
          : 0;
      const p = sampleTorsoPoint(L, baseY + yOff, theta, rxRaw + organicSeed, rzRaw + organicSeed, zBias);

      const vIdx = r * stride + c;
      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);
      if (vertexColorSlots && opts.colorSlotFn) {
        vertexColorSlots.push(opts.colorSlotFn(r, c, v, theta));
      }

      // Scale r/c back to logical range for any attachRule expecting original row/col indices
      const origR = Math.round((r / rows) * opts.rows);
      const origC = Math.round((c / Math.max(1, stride - 1)) * opts.cols);
      let att: VertexAttachment | null = null;
      if (opts.attachRule) {
        att = opts.attachRule(r === 0 ? 0 : r === rows ? opts.rows : origR, c === 0 ? 0 : c === stride - 1 ? opts.cols : origC, v, theta, p, vIdx);
      } else if (opts.pinTopRow && r === 0) {
        att = makeShoulderBlendedAttachment(vIdx, p, L, 1.0);
      }

      if (att) {
        attachments.push(att);
        invMasses.push(att.strength >= 0.99 ? 0 : 1.0);
      } else {
        invMasses.push(1.0);
      }
    }
  }

  return {
    id: opts.id,
    colorSlot: opts.colorSlot,
    positions,
    uvs,
    indices,
    invMasses,
    stretchEdges,
    bendEdges,
    attachments,
    vertexColorSlots,
    weave: opts.weave,
    pattern: opts.pattern,
    stiffnessScale: opts.stiffnessScale ?? 1.0,
    windScale: opts.windScale ?? 1.0,
    ignoreColliderTags: opts.ignoreColliderTags,
  };
}

type SleeveStyle =
  | 'fitted'
  | 'wide_straight'
  | 'hanging_rectangular'
  | 'bell_curved'
  | 'puff_gigot'
  | 'puffer';

interface SleeveOptions {
  id: string;
  side: 'left' | 'right';
  colorSlot: ClothPanelSpec['colorSlot'];
  style: SleeveStyle;
  lengthRatio: number; // 0.35 (short) .. 1.0 (full wrist)
  fullness: number;    // 0.7 .. 1.5
  hangingDrop?: number; // extra vertical drop in meters for Kimono/Yukata/Hanfu/Nhật Bình
  colorSlotFn?: (v: number) => ClothPanelSpec['colorSlot'];
  weave?: FabricWeaveType;
  pattern?: PatternKey;
  stiffnessScale?: number;
  windScale?: number;
  cuffBandRatio?: number;
}

function buildSleevePanel(L: RigLandmarks, opts: SleeveOptions): ClothPanelSpec {
  const isLeft = opts.side === 'left';
  const sideSign = isLeft ? 1 : -1;
  const shoulder = isLeft ? L.leftShoulder : L.rightShoulder;
  const elbow = isLeft ? L.leftElbow : L.rightElbow;
  const wrist = isLeft ? L.leftWrist : L.rightWrist;
  const upperFrame: BoneFrameId = isLeft ? 'leftUpperArm' : 'rightUpperArm';
  const forearmFrame: BoneFrameId = isLeft ? 'leftForearm' : 'rightForearm';
  const upperQuat = isLeft ? L.leftUpperArmQuat : L.rightUpperArmQuat;
  const forearmQuat = isLeft ? L.leftForearmQuat : L.rightForearmQuat;

  const rows = opts.style === 'hanging_rectangular' || opts.style === 'bell_curved' ? 20 : 18;
  const cols = opts.style === 'hanging_rectangular' ? 26 : 24;
  const { indices, stretchEdges, bendEdges, stride } = createGridTopology(rows, cols, true);

  const positions: number[] = [];
  const uvs: number[] = [];
  const invMasses: number[] = [];
  const attachments: VertexAttachment[] = [];
  const vertexColorSlots: Array<ClothPanelSpec['colorSlot']> | undefined = opts.colorSlotFn ? [] : undefined;

  const totalArmLen = shoulder.distanceTo(elbow) + elbow.distanceTo(wrist);
  const upperLen = shoulder.distanceTo(elbow);
  const effectiveLen = totalArmLen * opts.lengthRatio;

  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 at shoulder, 1 at cuff
    const dist = v * effectiveLen;
    const isUpper = dist <= upperLen;
    const segT = isUpper ? dist / Math.max(0.01, upperLen) : (dist - upperLen) / Math.max(0.01, totalArmLen - upperLen);

    const center = isUpper
      ? shoulder.clone().lerp(elbow, segT)
      : elbow.clone().lerp(wrist, Math.min(1, segT));

    const segDir = isUpper
      ? elbow.clone().sub(shoulder).normalize()
      : wrist.clone().sub(elbow).normalize();

    // Construct stable orthonormal frame around arm segment
    const worldUp = new THREE.Vector3(0, 1, 0);
    let sideAxis = new THREE.Vector3().crossVectors(segDir, worldUp);
    if (sideAxis.lengthSq() < 0.01) {
      sideAxis.set(0, 0, 1);
    } else {
      sideAxis.normalize();
    }
    const downAxis = new THREE.Vector3().crossVectors(sideAxis, segDir).normalize();
    // Ensure downAxis points roughly downward (-Y)
    if (downAxis.y > 0) downAxis.negate();

    for (let c = 0; c < stride; c++) {
      const u = c / cols;
      const phi = u * Math.PI * 2; // 0 = front/side, PI/2 = down, PI = back, 3PI/2 = top ridge
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi); // +1 is downward pouch, -1 is top arm ridge

      let baseR = THREE.MathUtils.lerp(0.076, 0.056, v) * opts.fullness;
      let dropY = 0;

      if (opts.style === 'fitted') {
        // Generous clearance over dense upperArm (0.058) and forearm (0.046) colliders so arms NEVER poke through!
        baseR = Math.max(0.056, THREE.MathUtils.lerp(0.074, 0.056, v) * opts.fullness);
      } else if (opts.style === 'wide_straight') {
        // Nhật Bình wide ceremonial sleeve: generous rectangular bell expansion
        baseR = THREE.MathUtils.lerp(0.092, 0.148, Math.pow(v, 0.72)) * opts.fullness;
        if (sinP > 0) {
          dropY = (opts.hangingDrop ?? 0.14) * sinP * (0.35 + 0.65 * v) * opts.fullness;
        }
      } else if (opts.style === 'hanging_rectangular') {
        // Kimono Furisode / Yukata Tamoto: hangs dramatically straight down below the arm!
        baseR = THREE.MathUtils.lerp(0.078, 0.072, v) * (0.85 + 0.15 * opts.fullness);
        if (sinP > 0) {
          // Rectangular envelope hanging downward with slight fullness along the whole sleeve
          const rectProfile = Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.5) * (1 - 0.08 * Math.pow(v, 3));
          dropY = (opts.hangingDrop ?? 0.36) * Math.pow(sinP, 0.85) * rectProfile * opts.fullness;
        }
      } else if (opts.style === 'bell_curved') {
        // Hanbok Baerae / Hanfu Guangxiu: graceful curved belly hanging below mid-to-cuff!
        const bellyCurve = Math.sin(v * Math.PI * 0.85);
        baseR = THREE.MathUtils.lerp(0.074, 0.125, v) * opts.fullness;
        if (sinP > 0) {
          dropY = (opts.hangingDrop ?? 0.28) * sinP * (0.25 + 0.95 * bellyCurve) * opts.fullness;
        }
      } else if (opts.style === 'puff_gigot') {
        // Victorian leg-of-mutton puff sleeve: huge dramatic puff at upper arm (v=0..0.48), fitted lower forearm!
        const puff = Math.exp(-Math.pow((v - 0.22) / 0.22, 2)) * 0.095 * opts.fullness;
        baseR = THREE.MathUtils.lerp(0.068, 0.036, v) + puff;
      } else if (opts.style === 'puffer') {
        // Down jacket quilted horizontal ribs
        const baffle = Math.abs(Math.sin(v * Math.PI * 5)) * 0.022;
        baseR = THREE.MathUtils.lerp(0.082, 0.064, v) * opts.fullness + baffle;
      }

      const pt = center
        .clone()
        .addScaledVector(sideAxis, cosP * baseR)
        .addScaledVector(downAxis, sinP * baseR);
      pt.y -= dropY;

      // Keep shoulder cap tucked cleanly into the torso armscye seam!
      if (r === 0) {
        pt.x += -sideSign * 0.022;
      } else if (r === 1) {
        pt.x += -sideSign * 0.010;
      }

      const vIdx = r * stride + c;
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
      if (vertexColorSlots && opts.colorSlotFn) {
        vertexColorSlots.push(opts.colorSlotFn(v));
      }

      const frame = isUpper ? upperFrame : forearmFrame;
      const framePos = isUpper ? shoulder : elbow;
      const frameQuat = isUpper ? upperQuat : forearmQuat;

      if (r === 0) {
        // Anchor armhole ring smoothly to Shoulder Position so shrugging/protracting lifts the sleeve!
        const off = worldToBoneLocal(pt, shoulder, L.torsoQuat);
        attachments.push({
          vertexIndex: vIdx,
          frameA: isLeft ? 'leftShoulder' : 'rightShoulder',
          offsetA: off,
          strength: 0.92,
        });
        invMasses.push(0.35);
      } else if (sinP < -0.58) {
        // Gentle top-seam support along arm so lower cloth hangs & bunches freely at elbow!
        const off = worldToBoneLocal(pt, framePos, frameQuat);
        attachments.push({
          vertexIndex: vIdx,
          frameA: frame,
          offsetA: off,
          strength: opts.style === 'fitted' || opts.style === 'puff_gigot' ? 0.32 : 0.48,
        });
        invMasses.push(1.0);
      } else if (opts.style === 'puffer' || (opts.style === 'puff_gigot' && v > 0.62)) {
        const off = worldToBoneLocal(pt, framePos, frameQuat);
        attachments.push({
          vertexIndex: vIdx,
          frameA: frame,
          offsetA: off,
          strength: 0.14,
        });
        invMasses.push(1.0);
      } else {
        invMasses.push(1.0);
      }
    }
  }

  return {
    id: opts.id,
    colorSlot: opts.colorSlot,
    positions,
    uvs,
    indices,
    invMasses,
    stretchEdges,
    bendEdges,
    attachments,
    vertexColorSlots,
    weave: opts.weave,
    pattern: opts.pattern,
    stiffnessScale: opts.stiffnessScale ?? 1.0,
    windScale: opts.windScale ?? 1.15,
    ignoreColliderTags: [isLeft ? 'leftClavicle' : 'rightClavicle'],
  };
}

/** Build a flowing physics ribbon/shawl/scarf strip (Hanbok Goreum, Hanfu Pibo, Obi tails) */
function buildRibbonPanel(
  L: RigLandmarks,
  id: string,
  colorSlot: ClothPanelSpec['colorSlot'],
  pointsAlongLength: THREE.Vector3[],
  width: number,
  anchorFrame: BoneFrameId,
  anchorQuat: THREE.Quaternion,
  anchorPos: THREE.Vector3,
  pinIndices: number[],
  windScale = 2.0,
): ClothPanelSpec {
  const rows = pointsAlongLength.length - 1;
  const cols = 3;
  const { indices, stretchEdges, bendEdges, stride } = createGridTopology(rows, cols, false);

  const positions: number[] = [];
  const uvs: number[] = [];
  const invMasses: number[] = [];
  const attachments: VertexAttachment[] = [];
  const pinSet = new Set(pinIndices);

  for (let r = 0; r <= rows; r++) {
    const center = pointsAlongLength[r];
    const next = pointsAlongLength[Math.min(rows, r + 1)];
    const prev = pointsAlongLength[Math.max(0, r - 1)];
    const tangent = next.clone().sub(prev).normalize();
    let side = new THREE.Vector3().crossVectors(tangent, new THREE.Vector3(0, 0, 1));
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);
    else side.normalize();

    for (let c = 0; c < stride; c++) {
      const u = c / cols;
      const pt = center.clone().addScaledVector(side, (u - 0.5) * width);
      const vIdx = r * stride + c;
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, r / rows);

      if (pinSet.has(r)) {
        attachments.push({
          vertexIndex: vIdx,
          frameA: anchorFrame,
          offsetA: worldToBoneLocal(pt, anchorPos, anchorQuat),
          strength: 1.0,
        });
        invMasses.push(0);
      } else {
        invMasses.push(1.0);
      }
    }
  }

  return {
    id,
    colorSlot,
    positions,
    uvs,
    indices,
    invMasses,
    stretchEdges,
    bendEdges,
    attachments,
    stiffnessScale: 0.45,
    windScale,
  };
}

/** Build flowing wide trousers (Áo Dài inner silk trousers, Modern Wide Trousers) */
function buildTrousersPanels(
  L: RigLandmarks,
  colorSlot: ClothPanelSpec['colorSlot'],
  fit: 'slim' | 'regular' | 'loose',
  yTop: number,
  yBottom: number,
): ClothPanelSpec[] {
  const fitScale = fit === 'slim' ? 0.88 : fit === 'loose' ? 1.38 : 1.1;
  const panels: ClothPanelSpec[] = [];

  // Waistband / Hip yoke
  panels.push(
    buildTubePanel(L, {
      id: 'trousers_pelvis',
      colorSlot,
      rows: 6,
      cols: 28,
      closedU: true,
      yTop,
      yBottom: L.pelvis.y - 0.07,
      profile: (v) => {
        const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.02, L.hipRadiusX + 0.025 * fitScale, v);
        const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.02, L.hipRadiusZ + 0.025 * fitScale, v);
        return [rx, rz];
      },
      attachRule: (r, _c, _v, _t, p, idx) =>
        r === 0
          ? {
              vertexIndex: idx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
              strength: 1.0,
            }
          : null,
      stiffnessScale: 1.1,
      windScale: 0.5,
    }),
  );

  // Left & Right Pant Legs
  const sides: Array<{ side: 'left' | 'right'; hip: THREE.Vector3; knee: THREE.Vector3; ankle: THREE.Vector3; frame: BoneFrameId; quat: THREE.Quaternion }> = [
    { side: 'left', hip: L.leftHip, knee: L.leftKnee, ankle: L.leftAnkle, frame: 'leftThigh', quat: L.leftThighQuat },
    { side: 'right', hip: L.rightHip, knee: L.rightKnee, ankle: L.rightAnkle, frame: 'rightThigh', quat: L.rightThighQuat },
  ];

  for (const s of sides) {
    const rows = 16;
    const cols = 16;
    const { indices, stretchEdges, bendEdges, stride } = createGridTopology(rows, cols, true);
    const positions: number[] = [];
    const uvs: number[] = [];
    const invMasses: number[] = [];
    const attachments: VertexAttachment[] = [];

    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const y = THREE.MathUtils.lerp(L.pelvis.y - 0.04, yBottom, v);
      const legCenter = v < 0.5
        ? s.hip.clone().lerp(s.knee, v * 2)
        : s.knee.clone().lerp(s.ankle, (v - 0.5) * 2);
      legCenter.y = y;

      const rad = THREE.MathUtils.lerp(0.095, 0.088 * fitScale, v) * (0.9 + 0.15 * fitScale);
      for (let c = 0; c < stride; c++) {
        const u = c / cols;
        const th = u * Math.PI * 2;
        const pt = new THREE.Vector3(
          legCenter.x + Math.sin(th) * rad,
          y,
          legCenter.z + Math.cos(th) * rad,
        );
        const vIdx = r * stride + c;
        positions.push(pt.x, pt.y, pt.z);
        uvs.push(u, v);

        if (r === 0) {
          attachments.push({
            vertexIndex: vIdx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(pt, L.pelvis, L.pelvisQuat),
            strength: 1.0,
          });
          invMasses.push(0);
        } else {
          invMasses.push(1.0);
        }
      }
    }

    panels.push({
      id: `trouser_${s.side}`,
      colorSlot,
      positions,
      uvs,
      indices,
      invMasses,
      stretchEdges,
      bendEdges,
      attachments,
      stiffnessScale: 0.9,
      windScale: 1.0,
    });
  }

  return panels;
}

// ============================================================================
// Master Garment Builder Dispatch (All 15 Garments!)
// ============================================================================

export function buildGarment(
  id: GarmentId,
  L: RigLandmarks,
  options: GarmentOptions,
): BuiltGarment {
  let built: BuiltGarment;
  switch (id) {
    case 'nhat_binh':
      built = buildNhatBinh(L, options, true);
      break;
    case 'nhat_binh_top':
      built = buildNhatBinh(L, options, false);
      break;
    case 'ao_dai':
      built = buildAoDai(L, options, true);
      break;
    case 'ao_dai_top':
      built = buildAoDai(L, options, false);
      break;
    case 'yukata':
      built = buildYukata(L, options);
      break;
    case 'kimono':
      built = buildKimono(L, options);
      break;
    case 'haori':
      built = buildHaori(L, options);
      break;
    case 'hanbok':
      built = buildHanbok(L, options, true, true);
      break;
    case 'hanbok_jeogori':
      built = buildHanbok(L, options, true, false);
      break;
    case 'hanbok_chima':
      built = buildHanbok(L, options, false, true);
      break;
    case 'hanfu':
      built = buildHanfu(L, options, true, true);
      break;
    case 'hanfu_top':
      built = buildHanfu(L, options, true, false);
      break;
    case 'hanfu_mamianqun':
      built = buildMamianqun(L, options);
      break;
    case 'hakama':
      built = buildHakama(L, options);
      break;
    case 'ao_dai_trousers':
      built = { panels: buildTrousersPanels(L, 'primary', options.fit, L.waist.y + 0.01, 0.06), extraColliders: () => [] };
      break;
    case 'victorian':
      built = buildVictorianDress(L, options, true, true);
      break;
    case 'victorian_bodice':
      built = buildVictorianDress(L, options, true, false);
      break;
    case 'victorian_skirt':
      built = buildVictorianDress(L, options, false, true);
      break;
    case 'grecian':
      built = buildGrecianChiton(L, options);
      break;
    case 'cloak':
      built = buildShoulderCloak(L, options);
      break;
    case 'shirt':
      built = buildModernShirt(L, options);
      break;
    case 'coat':
      built = buildTrenchCoat(L, options);
      break;
    case 'down_jacket':
      built = buildDownJacket(L, options);
      break;
    case 'pleated_skirt':
      built = buildPleatedSkirt(L, options);
      break;
    case 'long_skirt':
      built = buildLongSkirt(L, options);
      break;
    case 'trousers':
      built = buildWideTrousers(L, options);
      break;
  }

  // Auto-stitch sleeve armholes cleanly onto the main bodice/robe panel so raising arms or shrugging
  // shoulders pulls diagonal tension folds naturally across the chest and shoulders!
  const stitches: SeamStitchSpec[] = built.stitches ? [...built.stitches] : [];
  const bodyPanel = built.panels.find(
    (p) =>
      p.id.includes('outer_robe') ||
      p.id.includes('bodice') ||
      p.id.includes('body') ||
      p.id.includes('jeogori') ||
      p.id.includes('blouse'),
  );
  if (bodyPanel) {
    for (const p of built.panels) {
      if (p.id.includes('sleeve')) {
        stitches.push(...stitchTopRingToPanel(bodyPanel, p, 24, 0.095));
      }
    }
  }
  built.stitches = stitches;
  return built;
}

// ============================================================================
// 1. NHẬT BÌNH (Vietnamese Nguyễn Dynasty Royal Robe — Crisp UV Brocade & Ngũ Sắc!)
// ============================================================================
function buildNhatBinh(L: RigLandmarks, options: GarmentOptions, includeInnerSkirt = true): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const robeBottom = THREE.MathUtils.lerp(0.66, 0.16, (options.skirtLength - 30) / 70);
  const full = options.sleeveFullness;

  if (includeInnerSkirt) {
    panels.push(
      buildTubePanel(L, {
        id: 'nhat_binh_inner_skirt',
        colorSlot: 'secondary',
        weave: 'silk',
        rows: 16,
        cols: 28,
        closedU: true,
        yTop: L.waist.y + 0.03,
        yBottom: 0.10,
        profile: (v, theta) => {
          const pleat = Math.sin(theta * 14) * 0.006 * v;
          const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.028, 0.22, v) + pleat;
          const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.028, 0.19, v) + pleat;
          return [rx, rz];
        },
        attachRule: (r, _c, _v, _t, p, idx) =>
          r === 0
            ? {
                vertexIndex: idx,
                frameA: 'pelvis',
                offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
                strength: 1.0,
              }
            : null,
        stiffnessScale: 0.9,
        windScale: 0.75,
      }),
    );
  }

  // Outer Nhật Bình Royal Robe using razor-sharp 512x512 UV-mapped brocade collar & border!
  panels.push(
    buildTubePanel(L, {
      id: 'nhat_binh_outer_robe',
      colorSlot: 'primary',
      weave: 'brocade',
      pattern: options.showAccessory ? 'nhat_binh_robe' : 'plain',
      rows: 22,
      cols: 36,
      closedU: false,
      angleStart: 0.13,
      angleEnd: Math.PI * 2 - 0.13,
      yTop: L.neckBase.y - 0.004,
      yBottom: robeBottom,
      profile: (v, theta) => {
        const frontDist = Math.min(Math.abs(theta), Math.abs(theta - Math.PI * 2));
        const neckDrop = v < 0.15 && frontDist < 0.60 ? (1 - v / 0.15) * -0.048 : 0;
        const baseRx = THREE.MathUtils.lerp(L.chestRadiusX + 0.062, 0.36, Math.pow(v, 0.82));
        const baseRz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.062, 0.31, Math.pow(v, 0.82));
        const brocadeWave = Math.sin(theta * 10) * 0.011 * v;
        return [baseRx + brocadeWave, baseRz + brocadeWave, neckDrop];
      },
      attachRule: (r, _c, v, theta, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.55);
        const frontDist = Math.min(Math.abs(theta), Math.abs(theta - Math.PI * 2));
        if (v > 0.12 && v < 0.28 && frontDist < 0.28) {
          return {
            vertexIndex: idx,
            frameA: 'torso',
            offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
            strength: 0.5,
          };
        }
        return null;
      },
      stiffnessScale: 1.25,
      windScale: 0.95,
    }),
  );

  // Wide Ceremonial Sleeves with razor-sharp UV-mapped Ngũ Sắc 5-color brocade cuffs!
  panels.push(
    buildSleevePanel(L, {
      id: 'nhat_binh_sleeve_l',
      side: 'left',
      colorSlot: 'primary',
      weave: 'brocade',
      pattern: options.showAccessory ? 'nhat_binh_sleeve' : 'plain',
      style: 'wide_straight',
      lengthRatio: 0.96,
      fullness: full * 1.06,
      hangingDrop: 0.18,
      stiffnessScale: 1.15,
      windScale: 1.15,
    }),
    buildSleevePanel(L, {
      id: 'nhat_binh_sleeve_r',
      side: 'right',
      colorSlot: 'primary',
      weave: 'brocade',
      pattern: options.showAccessory ? 'nhat_binh_sleeve' : 'plain',
      style: 'wide_straight',
      lengthRatio: 0.96,
      fullness: full * 1.06,
      hangingDrop: 0.18,
      stiffnessScale: 1.15,
      windScale: 1.15,
    }),
  );

  return {
    panels,
    extraColliders: () => [],
  };
}

// ============================================================================
// 2. ÁO DÀI (Vietnamese Fitted Raglan Tunic, Split Tà & Flowing Silk Trousers)
// ============================================================================
function buildAoDai(L: RigLandmarks, options: GarmentOptions, includeTrousers = true): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const fitEase = options.fit === 'slim' ? 0.036 : options.fit === 'loose' ? 0.058 : 0.044;
  const panelBottom = THREE.MathUtils.lerp(0.55, 0.14, (options.skirtLength - 30) / 70);

  if (includeTrousers && options.showAccessory) {
    panels.push(...buildTrousersPanels(L, 'secondary', 'regular', L.waist.y - 0.01, 0.06));
  }

  panels.push(
    buildTubePanel(L, {
      id: 'ao_dai_bodice',
      colorSlot: 'primary',
      weave: 'silk',
      rows: 14,
      cols: 32,
      closedU: true,
      yTop: L.neckBase.y + (options.collarStyle === 'traditional' ? 0.044 : -0.008),
      yBottom: L.waist.y - 0.02,
      profile: (v) => {
        if (v < 0.14 && options.collarStyle === 'traditional') {
          return [0.068, 0.068];
        }
        const bodyV = THREE.MathUtils.clamp((v - 0.12) / 0.88, 0, 1);
        const bustCurve = Math.sin(bodyV * Math.PI) * 0.018;
        const rx = THREE.MathUtils.lerp(L.chestRadiusX + fitEase + 0.008, L.waistRadiusX + fitEase, bodyV) + bustCurve * 0.4;
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + fitEase + 0.018, L.waistRadiusZ + fitEase, bodyV) + bustCurve;
        return [rx, rz];
      },
      attachRule: (r, _c, v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (v < 0.26) return makeShoulderBlendedAttachment(idx, p, L, 0.72);
        if (r === 14) {
          return {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: 0.72,
          };
        }
        return {
          vertexIndex: idx,
          frameA: 'torso',
          offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
          strength: 0.2,
        };
      },
      stiffnessScale: 0.9,
      windScale: 0.5,
    }),
  );

  panels.push(
    buildTubePanel(L, {
      id: 'ao_dai_ta_front',
      colorSlot: 'primary',
      weave: 'silk',
      rows: 20,
      cols: 16,
      closedU: false,
      angleStart: -Math.PI * 0.43,
      angleEnd: Math.PI * 0.43,
      yTop: L.waist.y - 0.01,
      yBottom: panelBottom,
      profile: (v, theta) => {
        const rx = THREE.MathUtils.lerp(L.waistRadiusX + fitEase + 0.022, 0.26, Math.pow(v, 0.82));
        const rz = THREE.MathUtils.lerp(L.waistRadiusZ + fitEase + 0.030, 0.21, Math.pow(v, 0.82));
        const wave = Math.sin(theta * 5) * 0.007 * v;
        return [rx + wave, rz + wave, 0, 0.028];
      },
      attachRule: (r, _c, _v, _t, p, idx) =>
        r === 0
          ? {
              vertexIndex: idx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
              strength: 1.0,
            }
          : null,
      stiffnessScale: 0.58,
      windScale: 1.85,
    }),
  );

  panels.push(
    buildTubePanel(L, {
      id: 'ao_dai_ta_back',
      colorSlot: 'primary',
      weave: 'silk',
      rows: 20,
      cols: 16,
      closedU: false,
      angleStart: Math.PI * 0.57,
      angleEnd: Math.PI * 1.43,
      yTop: L.waist.y - 0.01,
      yBottom: panelBottom,
      profile: (v, theta) => {
        const rx = THREE.MathUtils.lerp(L.waistRadiusX + fitEase + 0.022, 0.26, Math.pow(v, 0.82));
        const rz = THREE.MathUtils.lerp(L.waistRadiusZ + fitEase + 0.030, 0.21, Math.pow(v, 0.82));
        const wave = Math.sin(theta * 5) * 0.007 * v;
        return [rx + wave, rz + wave, 0, -0.028];
      },
      attachRule: (r, _c, _v, _t, p, idx) =>
        r === 0
          ? {
              vertexIndex: idx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
              strength: 1.0,
            }
          : null,
      stiffnessScale: 0.58,
      windScale: 1.85,
    }),
  );

  const sleeveStyle: SleeveStyle = options.sleeveFullness > 1.12 ? 'bell_curved' : 'fitted';
  panels.push(
    buildSleevePanel(L, {
      id: 'ao_dai_sleeve_l',
      side: 'left',
      colorSlot: 'primary',
      weave: 'silk',
      style: sleeveStyle,
      lengthRatio: 0.96,
      fullness: Math.max(1.0, options.sleeveFullness),
      hangingDrop: 0.07,
      stiffnessScale: 0.8,
      windScale: 1.0,
    }),
    buildSleevePanel(L, {
      id: 'ao_dai_sleeve_r',
      side: 'right',
      colorSlot: 'primary',
      weave: 'silk',
      style: sleeveStyle,
      lengthRatio: 0.96,
      fullness: Math.max(1.0, options.sleeveFullness),
      hangingDrop: 0.07,
      stiffnessScale: 0.8,
      windScale: 1.0,
    }),
  );

  return { panels, extraColliders: () => [] };
}

// ============================================================================
// 3. YUKATA (Japanese Summer Cotton Robe + Hanhaba Obi)
// ============================================================================
function buildYukata(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  return buildJapaneseRobe(L, options, 'yukata');
}

// ============================================================================
// 4. KIMONO (Formal Furisode Silk Robe + Fukuro Obi + Sweeping Sleeves)
// ============================================================================
function buildKimono(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  return buildJapaneseRobe(L, options, 'kimono');
}

function buildJapaneseRobe(
  L: RigLandmarks,
  options: GarmentOptions,
  variant: 'yukata' | 'kimono',
): BuiltGarment {
  const isKimono = variant === 'kimono';
  const panels: ClothPanelSpec[] = [];
  const hemY = isKimono
    ? THREE.MathUtils.lerp(0.45, 0.07, (options.skirtLength - 30) / 70)
    : 0.14;

  // Main straight-wrapped kimono/yukata body (with cinch at the Obi waist!)
  panels.push(
    buildTubePanel(L, {
      id: `${variant}_body`,
      colorSlot: 'primary',
      rows: 24,
      cols: 32,
      closedU: true,
      yTop: L.neckBase.y - 0.01,
      yBottom: hemY,
      profile: (v, theta) => {
        const y = THREE.MathUtils.lerp(L.neckBase.y - 0.01, hemY, v);
        // Classic Y-collar neckline dip at front center
        const frontAngle = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
        const vNeck = v < 0.18 && frontAngle < 0.55 ? -(1 - v / 0.18) * (0.55 - frontAngle) * 0.22 : 0;

        // Cinched waist at obi (y ~ 0.98..1.12), slight ohashori blouse fold just above obi, clean cylindrical taper below
        let rx = L.chestRadiusX + 0.042;
        let rz = L.chestRadiusZ + 0.042;
        if (y > 1.09) {
          // Upper chest & ohashori blouson
          rx = L.chestRadiusX + 0.048;
          rz = L.chestRadiusZ + 0.046;
        } else if (y > 0.95) {
          // Under obi cinch
          rx = L.waistRadiusX + 0.028;
          rz = L.waistRadiusZ + 0.028;
        } else {
          // Long straight wrap skirt (slightly narrower wrap for Kimono elegance)
          const skirtT = THREE.MathUtils.clamp((0.95 - y) / Math.max(0.1, 0.95 - hemY), 0, 1);
          rx = THREE.MathUtils.lerp(L.hipRadiusX + 0.032, isKimono ? 0.215 : 0.205, skirtT);
          rz = THREE.MathUtils.lerp(L.hipRadiusZ + 0.032, isKimono ? 0.185 : 0.175, skirtT);
        }
        // Subtle front wrap overlap ridge at theta ~ 0.25
        const overlapBump = Math.exp(-Math.pow((frontAngle - 0.28) / 0.16, 2)) * 0.014;
        return [rx + overlapBump, rz + overlapBump, vNeck];
      },
      attachRule: (r, _c, v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.6);
        // Obi waist anchor rows keep the kimono cinched crisply around the waist
        const y = THREE.MathUtils.lerp(L.neckBase.y - 0.01, hemY, v);
        if (y >= 0.96 && y <= 1.10) {
          return {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: 0.72,
          };
        }
        return null;
      },
      stiffnessScale: isKimono ? 1.05 : 1.25,
      windScale: isKimono ? 0.85 : 0.95,
    }),
  );

  // Layered Y-Collar (Eri / Kasane-eri)
  panels.push(
    buildTubePanel(L, {
      id: `${variant}_collar`,
      colorSlot: 'secondary',
      rows: 5,
      cols: 22,
      closedU: false,
      angleStart: -Math.PI * 0.88,
      angleEnd: Math.PI * 0.88,
      yTop: L.neckBase.y + 0.02,
      yBottom: L.chest.y - 0.08,
      profile: (v, theta) => {
        const absT = Math.abs(theta);
        const yDrop = absT < 0.85 ? -(0.85 - absT) * 0.16 * (0.4 + 0.6 * v) : 0.04;
        const rx = THREE.MathUtils.lerp(0.082, L.chestRadiusX + 0.048, Math.min(1, absT / 1.4));
        const rz = THREE.MathUtils.lerp(0.095, L.chestRadiusZ + 0.056, Math.min(1, absT / 1.4));
        return [rx, rz, yDrop];
      },
      attachRule: (r, _c, _v, _t, p, idx) =>
        makeShoulderBlendedAttachment(idx, p, L, r <= 1 ? 0.95 : 0.45),
      stiffnessScale: 1.6,
      windScale: 0.2,
    }),
  );

  // Wide Obi Sash (Fukuro Obi for Kimono, Hanhaba Obi for Yukata)
  if (options.showAccessory) {
    const obiTop = isKimono ? L.waist.y + 0.11 : L.waist.y + 0.075;
    const obiBot = isKimono ? L.waist.y - 0.10 : L.waist.y - 0.065;
    panels.push(
      buildTubePanel(L, {
        id: `${variant}_obi`,
        colorSlot: 'accent',
        rows: 6,
        cols: 28,
        closedU: true,
        yTop: obiTop,
        yBottom: obiBot,
        profile: () => [L.waistRadiusX + 0.048, L.waistRadiusZ + 0.048],
        attachRule: (_r, _c, _v, _t, p, idx) => ({
          vertexIndex: idx,
          frameA: 'pelvis',
          offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
          strength: 0.92,
        }),
        stiffnessScale: 2.2,
        windScale: 0.1,
      }),
    );

    // Back Obi Bow / Taiko Knot tails (physics-draped!)
    const backCenter = L.waist.clone().add(new THREE.Vector3(0, 0.02, -(L.waistRadiusZ + 0.065)));
    const tailLen = isKimono ? 0.34 : 0.24;
    for (const dir of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 7; i++) {
        const t = i / 7;
        pts.push(
          backCenter.clone().add(new THREE.Vector3(dir * (0.04 + t * 0.065), -t * tailLen, -0.025 - Math.sin(t * Math.PI) * 0.03)),
        );
      }
      panels.push(
        buildRibbonPanel(
          L,
          `${variant}_obi_tail_${dir > 0 ? 'l' : 'r'}`,
          'accent',
          pts,
          isKimono ? 0.12 : 0.095,
          'pelvis',
          L.pelvisQuat,
          L.pelvis,
          [0, 1],
          0.95,
        ),
      );
    }
  }

  // Hanging Rectangular Sleeves (Dramatic Furisode for Kimono, crisp Tamoto for Yukata)
  const sleeveDrop = isKimono ? 0.44 : 0.23;
  panels.push(
    buildSleevePanel(L, {
      id: `${variant}_sleeve_l`,
      side: 'left',
      colorSlot: 'primary',
      style: 'hanging_rectangular',
      lengthRatio: isKimono ? 0.92 : 0.78,
      fullness: options.sleeveFullness,
      hangingDrop: sleeveDrop,
      stiffnessScale: isKimono ? 0.85 : 1.15,
      windScale: isKimono ? 1.65 : 1.2,
    }),
    buildSleevePanel(L, {
      id: `${variant}_sleeve_r`,
      side: 'right',
      colorSlot: 'primary',
      style: 'hanging_rectangular',
      lengthRatio: isKimono ? 0.92 : 0.78,
      fullness: options.sleeveFullness,
      hangingDrop: sleeveDrop,
      stiffnessScale: isKimono ? 0.85 : 1.15,
      windScale: isKimono ? 1.65 : 1.2,
    }),
  );

  // Rigid Obi bow pillow & obijime cord on back
  const rigidMeshes: BuiltGarment['rigidMeshes'] = options.showAccessory
    ? (Lm, pal) => {
        const g = new THREE.Group();
        const obiMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.7 });
        const trimMat = new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.6 });

        const bow = new THREE.Mesh(
          new THREE.BoxGeometry(isKimono ? 0.22 : 0.19, isKimono ? 0.20 : 0.11, 0.075),
          obiMat,
        );
        bow.userData.colorSlot = 'accent';
        const localBack = new THREE.Vector3(0, 0.13, -(Lm.waistRadiusZ + 0.078))
          .applyQuaternion(Lm.pelvisQuat)
          .add(Lm.pelvis);
        bow.position.copy(localBack);
        bow.quaternion.copy(Lm.pelvisQuat);
        bow.castShadow = true;
        g.add(bow);

        // Obijime thin waist cord around obi center
        const cord = new THREE.Mesh(
          new THREE.TorusGeometry(Lm.waistRadiusX + 0.052, 0.008, 10, 32),
          trimMat,
        );
        cord.userData.colorSlot = 'trim';
        cord.rotation.x = Math.PI / 2;
        cord.scale.set(1, (Lm.waistRadiusZ + 0.052) / (Lm.waistRadiusX + 0.052), 1);
        const cordPos = new THREE.Vector3(0, 0.14, 0).applyQuaternion(Lm.pelvisQuat).add(Lm.pelvis);
        cord.position.copy(cordPos);
        g.add(cord);

        return g;
      }
    : undefined;

  return {
    panels,
    extraColliders: () => [],
    rigidMeshes,
  };
}

// ============================================================================
// 5. HANBOK (Korean Cropped Jeogori, Curved Baerae Sleeves, Goreum & Dome Chima)
// ============================================================================
function buildHanbok(
  L: RigLandmarks,
  options: GarmentOptions,
  includeTop = true,
  includeBottom = true,
): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const vol = options.skirtVolume;
  const skirtBottom = THREE.MathUtils.lerp(0.46, 0.07, (options.skirtLength - 30) / 70);

  if (includeBottom) {
    panels.push(
      buildTubePanel(L, {
        id: 'hanbok_chima',
        colorSlot: 'primary',
        weave: 'silk',
        rows: 22,
        cols: 40,
        closedU: true,
        yTop: L.chest.y - 0.07,
        yBottom: skirtBottom,
        profile: (v, theta) => {
          const dome = Math.pow(Math.sin(v * Math.PI * 0.56), 0.72);
          const pleat = Math.sin(theta * 24) * (0.012 + 0.014 * v);
          const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.032, 0.44 * vol, dome) + pleat;
          const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.036, 0.41 * vol, dome) + pleat;
          return [rx, rz];
        },
        attachRule: (r, _c, _v, _t, p, idx) =>
          r === 0
            ? {
                vertexIndex: idx,
                frameA: 'torso',
                offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
                strength: 1.0,
              }
            : null,
        stiffnessScale: 1.15,
        windScale: 1.25,
      }),
    );
  }

  if (includeTop) {
    const topSlot: ClothPanelSpec['colorSlot'] = includeBottom ? 'secondary' : 'primary';
    panels.push(
      buildTubePanel(L, {
        id: 'hanbok_jeogori',
        colorSlot: topSlot,
        weave: 'silk',
        rows: 10,
        cols: 28,
        closedU: true,
        yTop: L.neckBase.y - 0.005,
        yBottom: L.chest.y - 0.095,
        profile: (v, theta) => {
          const frontAngle = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
          const yNeck = v < 0.35 && frontAngle < 0.52 ? -(1 - v / 0.35) * (0.52 - frontAngle) * 0.14 : 0;
          const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.048, L.chestRadiusX + 0.062, v);
          const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.050, L.chestRadiusZ + 0.064, v);
          return [rx, rz, yNeck];
        },
        attachRule: (r, _c, _v, _t, p, idx) => {
          if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
          if (r <= 2) return makeShoulderBlendedAttachment(idx, p, L, 0.55);
          return null;
        },
        stiffnessScale: 1.2,
        windScale: 0.7,
      }),
    );

    panels.push(
      buildTubePanel(L, {
        id: 'hanbok_dongjeong',
        colorSlot: 'trim',
        weave: 'cotton',
        rows: 3,
        cols: 20,
        closedU: false,
        angleStart: -Math.PI * 0.72,
        angleEnd: Math.PI * 0.72,
        yTop: L.neckBase.y + 0.015,
        yBottom: L.neckBase.y - 0.055,
        profile: (_v, theta) => {
          const frontDrop = Math.cos(theta) > 0.4 ? -(Math.cos(theta) - 0.4) * 0.08 : 0;
          return [0.088, 0.096, frontDrop];
        },
        attachRule: (_r, _c, _v, _t, p, idx) => makeShoulderBlendedAttachment(idx, p, L, 0.95),
        stiffnessScale: 2.0,
        windScale: 0.1,
      }),
    );

    panels.push(
      buildSleevePanel(L, {
        id: 'hanbok_sleeve_l',
        side: 'left',
        colorSlot: topSlot,
        weave: 'silk',
        style: 'bell_curved',
        lengthRatio: 0.94,
        fullness: options.sleeveFullness * 0.98,
        hangingDrop: 0.12,
        stiffnessScale: 1.1,
        windScale: 1.0,
      }),
      buildSleevePanel(L, {
        id: 'hanbok_sleeve_r',
        side: 'right',
        colorSlot: topSlot,
        weave: 'silk',
        style: 'bell_curved',
        lengthRatio: 0.94,
        fullness: options.sleeveFullness * 0.98,
        hangingDrop: 0.12,
        stiffnessScale: 1.1,
        windScale: 1.0,
      }),
    );

    if (options.showAccessory) {
      const tieOrigin = L.chest.clone().add(new THREE.Vector3(-0.045, -0.055, L.chestRadiusZ + 0.072));
      for (const [idx, len, xDrift] of [
        [0, 0.46, -0.03],
        [1, 0.36, 0.025],
      ] as const) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          pts.push(tieOrigin.clone().add(new THREE.Vector3(xDrift * t, -len * t, 0.025 + t * 0.06)));
        }
        panels.push(
          buildRibbonPanel(
            L,
            `hanbok_goreum_${idx}`,
            'accent',
            pts,
            0.048,
            'torso',
            L.torsoQuat,
            L.chest,
            [0],
            2.2,
          ),
        );
      }
    }
  }

  const extraColliders = (Lm: RigLandmarks): BodyCollider[] =>
    includeBottom
      ? [
          {
            type: 'ellipsoid',
            a: Lm.pelvis.clone().add(new THREE.Vector3(0, -0.26, 0)),
            r: 0.52 * vol,
            radii: new THREE.Vector3(0.36 * vol, 0.50, 0.34 * vol),
            quat: Lm.pelvisQuat.clone(),
            invQuat: Lm.pelvisQuat.clone().invert(),
            tag: 'sokchima_dome',
          },
        ]
      : [];

  return { panels, extraColliders };
}

// ============================================================================
// 6. HANFU (Cross-Collar Ruqun, Guangxiu Wide Sleeves & Pibo Floating Silk Shawl)
// ============================================================================
function buildHanfu(
  L: RigLandmarks,
  options: GarmentOptions,
  includeTop = true,
  includeBottom = true,
): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const skirtBottom = THREE.MathUtils.lerp(0.45, 0.06, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  if (includeBottom) {
    panels.push(
      buildTubePanel(L, {
        id: 'hanfu_skirt',
        colorSlot: 'primary',
        weave: 'silk',
        pattern: 'hanfu_hem',
        rows: 22,
        cols: 38,
        closedU: true,
        yTop: L.chest.y - 0.09,
        yBottom: skirtBottom,
        profile: (v, theta) => {
          const pleat = Math.sin(theta * 20) * (0.01 + 0.016 * v);
          const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.036, 0.36 * vol, Math.pow(v, 0.85)) + pleat;
          const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.038, 0.32 * vol, Math.pow(v, 0.85)) + pleat;
          return [rx, rz];
        },
        attachRule: (r, _c, _v, _t, p, idx) =>
          r === 0
            ? {
                vertexIndex: idx,
                frameA: 'torso',
                offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
                strength: 1.0,
              }
            : null,
        stiffnessScale: 0.65,
        windScale: 1.55,
      }),
    );

    panels.push(
      buildTubePanel(L, {
        id: 'hanfu_sash',
        colorSlot: 'accent',
        weave: 'silk',
        rows: 3,
        cols: 26,
        closedU: true,
        yTop: L.chest.y - 0.08,
        yBottom: L.chest.y - 0.135,
        profile: () => [L.waistRadiusX + 0.048, L.waistRadiusZ + 0.048],
        attachRule: (_r, _c, _v, _t, p, idx) => ({
          vertexIndex: idx,
          frameA: 'torso',
          offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
          strength: 0.9,
        }),
        stiffnessScale: 1.5,
        windScale: 0.2,
      }),
    );

    const sashOrigin = L.chest.clone().add(new THREE.Vector3(0, -0.11, L.waistRadiusZ + 0.056));
    for (const dir of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        pts.push(sashOrigin.clone().add(new THREE.Vector3(dir * (0.02 + t * 0.04), -t * 0.56, 0.015 + t * 0.04)));
      }
      panels.push(
        buildRibbonPanel(
          L,
          `hanfu_waist_tail_${dir > 0 ? 'l' : 'r'}`,
          'accent',
          pts,
          0.04,
          'torso',
          L.torsoQuat,
          L.chest,
          [0],
          2.3,
        ),
      );
    }
  }

  if (includeTop) {
    const topSlot: ClothPanelSpec['colorSlot'] = includeBottom ? 'secondary' : 'primary';
    panels.push(
      buildTubePanel(L, {
        id: 'hanfu_blouse',
        colorSlot: topSlot,
        weave: 'silk',
        rows: 11,
        cols: 28,
        closedU: true,
        yTop: L.neckBase.y - 0.005,
        yBottom: includeBottom ? L.chest.y - 0.11 : L.pelvis.y - 0.06,
        profile: (v, theta) => {
          const frontAngle = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
          const yNeck = v < 0.35 && frontAngle < 0.6 ? -(1 - v / 0.35) * (0.6 - frontAngle) * 0.16 : 0;
          return [L.chestRadiusX + 0.046, L.chestRadiusZ + 0.048, yNeck];
        },
        attachRule: (r, _c, _v, _t, p, idx) => {
          if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
          if (r <= 2) return makeShoulderBlendedAttachment(idx, p, L, 0.55);
          return null;
        },
        stiffnessScale: 0.8,
        windScale: 0.7,
      }),
    );

    panels.push(
      buildSleevePanel(L, {
        id: 'hanfu_sleeve_l',
        side: 'left',
        colorSlot: topSlot,
        weave: 'silk',
        style: 'bell_curved',
        lengthRatio: 0.96,
        fullness: options.sleeveFullness * 1.12,
        hangingDrop: 0.34,
        stiffnessScale: 0.58,
        windScale: 1.9,
      }),
      buildSleevePanel(L, {
        id: 'hanfu_sleeve_r',
        side: 'right',
        colorSlot: topSlot,
        weave: 'silk',
        style: 'bell_curved',
        lengthRatio: 0.96,
        fullness: options.sleeveFullness * 1.12,
        hangingDrop: 0.34,
        stiffnessScale: 0.58,
        windScale: 1.9,
      }),
    );

    if (options.showAccessory) {
      const piboPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 26; i++) {
        const t = i / 26;
        if (t < 0.32) {
          const lt = t / 0.32;
          piboPts.push(
            L.leftElbow
              .clone()
              .add(new THREE.Vector3(0.08 * (1 - lt), -0.58 * (1 - lt), 0.04))
              .lerp(L.leftShoulder.clone().add(new THREE.Vector3(0.02, 0.045, -0.02)), lt),
          );
        } else if (t <= 0.68) {
          const mt = (t - 0.32) / 0.36;
          const leftTop = L.leftShoulder.clone().add(new THREE.Vector3(0.02, 0.045, -0.03));
          const backMid = L.neckBase.clone().add(new THREE.Vector3(0, -0.06, -0.14));
          const rightTop = L.rightShoulder.clone().add(new THREE.Vector3(-0.02, 0.045, -0.03));
          const p1 = leftTop.clone().lerp(backMid, mt);
          const p2 = backMid.clone().lerp(rightTop, mt);
          piboPts.push(p1.lerp(p2, mt));
        } else {
          const rt = (t - 0.68) / 0.32;
          piboPts.push(
            L.rightShoulder
              .clone()
              .add(new THREE.Vector3(-0.02, 0.045, -0.02))
              .lerp(L.rightElbow.clone().add(new THREE.Vector3(-0.08, -0.58, 0.04)), rt),
          );
        }
      }

      const piboSpec = buildRibbonPanel(
        L,
        'hanfu_pibo',
        'trim',
        piboPts,
        0.11,
        'torso',
        L.torsoQuat,
        L.chest,
        [],
        2.5,
      );
      piboSpec.weave = 'silk';
      const stride = 4;
      for (const [rowIdx, frame, pos] of [
        [8, 'leftShoulder', L.leftShoulder],
        [9, 'leftShoulder', L.leftShoulder],
        [17, 'rightShoulder', L.rightShoulder],
        [18, 'rightShoulder', L.rightShoulder],
      ] as Array<[number, BoneFrameId, THREE.Vector3]>) {
        for (let c = 0; c < stride; c++) {
          const vIdx = rowIdx * stride + c;
          const p = new THREE.Vector3(
            piboSpec.positions[vIdx * 3],
            piboSpec.positions[vIdx * 3 + 1],
            piboSpec.positions[vIdx * 3 + 2],
          );
          piboSpec.attachments.push({
            vertexIndex: vIdx,
            frameA: frame,
            offsetA: worldToBoneLocal(p, pos, L.torsoQuat),
            strength: 0.88,
          });
          piboSpec.invMasses[vIdx] = 0.25;
        }
      }
      panels.push(piboSpec);
    }
  }

  return { panels, extraColliders: () => [] };
}

// ============================================================================
// 7. VICTORIAN DRESS (Corseted Bodice, Leg-of-Mutton Sleeves & Crinoline Gown)
// ============================================================================
function buildVictorianDress(
  L: RigLandmarks,
  options: GarmentOptions,
  includeTop = true,
  includeBottom = true,
): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const vol = options.skirtVolume;
  const skirtBottom = THREE.MathUtils.lerp(0.42, 0.05, (options.skirtLength - 30) / 70);
  const isHighCollar = options.collarStyle === 'traditional';

  if (includeTop) {
    const bodiceSlot: ClothPanelSpec['colorSlot'] = includeBottom ? 'secondary' : 'primary';
    panels.push(
      buildTubePanel(L, {
        id: 'victorian_bodice',
        colorSlot: bodiceSlot,
        weave: 'brocade',
        rows: 13,
        cols: 32,
        closedU: true,
        yTop: isHighCollar ? L.neckBase.y + 0.04 : L.neckBase.y - 0.055,
        yBottom: L.waist.y - 0.04,
        profile: (v, theta) => {
          if (isHighCollar && v < 0.14) return [0.068, 0.068];
          const frontAngle = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
          const sweetheart = !isHighCollar && v < 0.2 ? -Math.cos(frontAngle * 2) * 0.02 * (1 - v / 0.2) : 0;
          const vWaist = v > 0.78 && frontAngle < 0.7 ? -(0.7 - frontAngle) * 0.055 * ((v - 0.78) / 0.22) : 0;
          // Generous clearance over dense chest/bust colliders so bust NEVER pokes through!
          const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.048, L.waistRadiusX + 0.032, v);
          const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.056, L.waistRadiusZ + 0.034, v);
          return [rx, rz, sweetheart + vWaist];
        },
        attachRule: (r, _c, v, _t, p, idx) => {
          if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
          if (v < 0.28) return makeShoulderBlendedAttachment(idx, p, L, 0.7);
          return {
            vertexIndex: idx,
            frameA: 'torso',
            offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
            strength: 0.28,
          };
        },
        stiffnessScale: 1.75,
        windScale: 0.18,
      }),
    );

    panels.push(
      buildSleevePanel(L, {
        id: 'victorian_sleeve_l',
        side: 'left',
        colorSlot: bodiceSlot,
        weave: 'brocade',
        style: 'puff_gigot',
        lengthRatio: isHighCollar ? 0.94 : 0.48,
        fullness: options.sleeveFullness * 1.15,
        stiffnessScale: 1.45,
        windScale: 0.75,
      }),
      buildSleevePanel(L, {
        id: 'victorian_sleeve_r',
        side: 'right',
        colorSlot: bodiceSlot,
        weave: 'brocade',
        style: 'puff_gigot',
        lengthRatio: isHighCollar ? 0.94 : 0.48,
        fullness: options.sleeveFullness * 1.15,
        stiffnessScale: 1.45,
        windScale: 0.75,
      }),
    );
  }

  if (includeBottom) {
    panels.push(
      buildTubePanel(L, {
        id: 'victorian_crinoline_skirt',
        colorSlot: 'primary',
        weave: 'brocade',
        pattern: 'victorian_damask',
        rows: 22,
        cols: 44,
        closedU: true,
        yTop: L.waist.y - 0.03,
        yBottom: skirtBottom,
        profile: (v, theta) => {
          const bell = Math.pow(Math.sin(v * Math.PI * 0.55), 0.72);
          const backFactor = Math.max(0, -Math.cos(theta));
          const bustle = backFactor * 0.12 * vol * Math.sin(v * Math.PI * 0.85);
          const pleats = Math.sin(theta * 24) * (0.010 + 0.014 * v);
          const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.032, 0.48 * vol, bell) + pleats;
          const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.032, 0.45 * vol, bell) + bustle + pleats;
          return [rx, rz, 0, -bustle * 0.36];
        },
        attachRule: (r, _c, _v, _t, p, idx) =>
          r === 0
            ? {
                vertexIndex: idx,
                frameA: 'pelvis',
                offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
                strength: 1.0,
              }
            : null,
        stiffnessScale: 1.3,
        windScale: 0.95,
        ignoreColliderTags: ['victorian_overskirt_support'],
      }),
    );

    if (options.showAccessory) {
      panels.push(
        buildTubePanel(L, {
          id: 'victorian_overskirt',
          colorSlot: 'secondary',
          weave: 'brocade',
          rows: 13,
          cols: 36,
          closedU: true,
          yTop: L.waist.y - 0.02,
          yBottom: L.pelvis.y - 0.32,
          profile: (v, theta) => {
            const backFactor = Math.max(0, -Math.cos(theta));
            const swag = Math.sin(theta * 2 - Math.PI / 2) * 0.042 * v;
            const bustle = backFactor * 0.14 * vol * v;
            const ruffle = Math.sin(theta * 18) * 0.014 * v;
            const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.052, 0.49 * vol, Math.pow(v, 0.68)) + ruffle;
            const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.052, 0.47 * vol, Math.pow(v, 0.68)) + bustle + ruffle;
            return [rx, rz, swag, -bustle * 0.38];
          },
          attachRule: (r, _c, _v, _t, p, idx) =>
            r === 0
              ? {
                  vertexIndex: idx,
                  frameA: 'pelvis',
                  offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
                  strength: 1.0,
                }
              : null,
          stiffnessScale: 1.35,
          windScale: 1.05,
          ignoreColliderTags: ['victorian_crinoline'],
        }),
      );
    }
  }

  const extraColliders = (Lm: RigLandmarks): BodyCollider[] =>
    includeBottom
      ? [
          {
            type: 'ellipsoid',
            a: Lm.pelvis.clone().add(new THREE.Vector3(0, -0.34, -0.05 * vol)),
            r: 0.56 * vol,
            radii: new THREE.Vector3(0.42 * vol, 0.51, 0.44 * vol),
            quat: Lm.pelvisQuat.clone(),
            invQuat: Lm.pelvisQuat.clone().invert(),
            tag: 'victorian_crinoline',
          },
          {
            type: 'ellipsoid',
            a: Lm.pelvis.clone().add(new THREE.Vector3(0, -0.28, -0.055 * vol)),
            r: 0.66 * vol,
            radii: new THREE.Vector3(0.50 * vol, 0.54, 0.52 * vol),
            quat: Lm.pelvisQuat.clone(),
            invQuat: Lm.pelvisQuat.clone().invert(),
            tag: 'victorian_overskirt_support',
          },
        ]
      : [];

  return { panels, extraColliders };
}

// ============================================================================
// NEW TRADITIONAL TOP & BOTTOM BUILDERS: HAORI, MAMIANQUN & HAKAMA
// ============================================================================
function buildHaori(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const hemY = THREE.MathUtils.lerp(0.84, 0.46, (options.skirtLength - 30) / 70);

  panels.push(
    buildTubePanel(L, {
      id: 'haori_body',
      colorSlot: 'primary',
      weave: 'silk',
      rows: 18,
      cols: 32,
      closedU: false,
      angleStart: 0.24, // Open front haori lapel
      angleEnd: Math.PI * 2 - 0.24,
      yTop: L.neckBase.y - 0.005,
      yBottom: hemY,
      profile: (v) => {
        const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.056, 0.27, v);
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.058, 0.22, v);
        return [rx, rz];
      },
      attachRule: (r, _c, _v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.55);
        return null;
      },
      stiffnessScale: 1.15,
      windScale: 1.1,
    }),
  );

  panels.push(
    buildSleevePanel(L, {
      id: 'haori_sleeve_l',
      side: 'left',
      colorSlot: 'primary',
      weave: 'silk',
      style: 'hanging_rectangular',
      lengthRatio: 0.80,
      fullness: options.sleeveFullness,
      hangingDrop: 0.24,
      stiffnessScale: 1.05,
      windScale: 1.25,
    }),
    buildSleevePanel(L, {
      id: 'haori_sleeve_r',
      side: 'right',
      colorSlot: 'primary',
      weave: 'silk',
      style: 'hanging_rectangular',
      lengthRatio: 0.80,
      fullness: options.sleeveFullness,
      hangingDrop: 0.24,
      stiffnessScale: 1.05,
      windScale: 1.25,
    }),
  );

  return { panels, extraColliders: () => [] };
}

function buildMamianqun(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.45, 0.07, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  // Authentic Ming Horse-Face Skirt: smooth flat front/back center panels + dense knife side pleats + gold zhuanghua hem!
  const panel = buildTubePanel(L, {
    id: 'hanfu_mamianqun',
    colorSlot: 'primary',
    weave: 'brocade',
    pattern: 'hanfu_hem',
    rows: 22,
    cols: 44,
    closedU: true,
    yTop: L.waist.y + 0.02,
    yBottom: hemY,
    profile: (v, theta) => {
      // Smooth front (cos ~ +1) & back (cos ~ -1) horse-face panels, dense side pleats where |sin(theta)| is large!
      const sideMask = THREE.MathUtils.smoothstep(Math.abs(Math.sin(theta)), 0.32, 0.56);
      const saw = Math.asin(Math.sin(theta * 26)) / (Math.PI / 2);
      const pleatAmp = sideMask * (0.010 + 0.024 * v) * vol;
      const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.028, 0.38 * vol, Math.pow(v, 0.85)) + pleatAmp * saw;
      const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.030, 0.30 * vol, Math.pow(v, 0.85)) + pleatAmp * saw * 0.5;
      return [rx, rz];
    },
    attachRule: (r, _c, _v, _t, p, idx) =>
      r <= 1
        ? {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: r === 0 ? 1.0 : 0.65,
          }
        : null,
    stiffnessScale: 1.35,
    windScale: 1.3,
  });

  return { panels: [panel], extraColliders: () => [] };
}

function buildHakama(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.45, 0.08, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  const panels: ClothPanelSpec[] = [];

  // Crisp Hakama Waistband (Himo)
  panels.push(
    buildTubePanel(L, {
      id: 'hakama_waistband',
      colorSlot: 'accent',
      weave: 'cotton',
      rows: 4,
      cols: 28,
      closedU: true,
      yTop: L.waist.y + 0.04,
      yBottom: L.waist.y - 0.03,
      profile: () => [L.waistRadiusX + 0.038, L.waistRadiusZ + 0.038],
      attachRule: (_r, _c, _v, _t, p, idx) => ({
        vertexIndex: idx,
        frameA: 'pelvis',
        offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
        strength: 0.95,
      }),
      stiffnessScale: 2.0,
      windScale: 0.1,
    }),
  );

  // Wide pleated Hakama skirt-trousers with crisp Sendaihira pinstripe weave & 5 deep box pleats!
  panels.push(
    buildTubePanel(L, {
      id: 'hakama_pleats',
      colorSlot: 'primary',
      weave: 'wool',
      pattern: 'hakama_weave',
      rows: 22,
      cols: 42,
      closedU: true,
      yTop: L.waist.y - 0.01,
      yBottom: hemY,
      profile: (v, theta) => {
        const deepPleat = Math.cos(theta * 10) * (0.016 + 0.014 * v);
        const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.035, 0.34 * vol, v) + deepPleat;
        const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.035, 0.25 * vol, v) + deepPleat * 0.7;
        return [rx, rz];
      },
      attachRule: (r, _c, _v, _t, p, idx) =>
        r <= 1
          ? {
              vertexIndex: idx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
              strength: r === 0 ? 1.0 : 0.6,
            }
          : null,
      stiffnessScale: 1.45,
      windScale: 1.1,
    }),
  );

  return { panels, extraColliders: () => [] };
}

// ============================================================================
// 8. GRECIAN CHITON (Pinned-Shoulder Draped Linen — Showcases Shoulder Position!)
// ============================================================================
function buildGrecianChiton(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const hemY = THREE.MathUtils.lerp(0.46, 0.08, (options.skirtLength - 30) / 70);

  // Full draped column chiton pinned ONLY at the left & right shoulders (fibulae) and softly cinched at waist!
  panels.push(
    buildTubePanel(L, {
      id: 'grecian_chiton',
      colorSlot: 'primary',
      rows: 24,
      cols: 36,
      closedU: true,
      yTop: L.neckBase.y - 0.02,
      yBottom: hemY,
      profile: (v, theta) => {
        // Cowl neckline sag in front & back between the two shoulder clasps!
        const shoulderProximity = Math.abs(Math.sin(theta)); // 1 at shoulders, 0 at front/back center
        const cowlDip = v < 0.28 ? -(1 - shoulderProximity) * 0.085 * (1 - v / 0.28) : 0;
        const drapeFolds = Math.sin(theta * 18) * (0.012 + 0.012 * v);
        const y = THREE.MathUtils.lerp(L.neckBase.y - 0.02, hemY, v);
        // Cinched near empire/natural waist
        const waistPinch = Math.exp(-Math.pow((y - (L.waist.y + 0.05)) / 0.08, 2)) * 0.045;
        const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.06, 0.28, v) - waistPinch + drapeFolds;
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.055, 0.24, v) - waistPinch + drapeFolds;
        return [rx, rz, cowlDip];
      },
      attachRule: (r, _c, v, theta, p, idx) => {
        // Pin specifically at the two shoulder clasps (theta near +PI/2 and -PI/2) so lifting ONE shoulder creates dramatic diagonal cowl folds across the entire chest!
        if (r === 0 && Math.abs(Math.sin(theta)) > 0.72) {
          return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        }
        const y = THREE.MathUtils.lerp(L.neckBase.y - 0.02, hemY, v);
        if (Math.abs(y - (L.waist.y + 0.05)) < 0.03) {
          return {
            vertexIndex: idx,
            frameA: 'torso',
            offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
            strength: 0.45,
          };
        }
        return null;
      },
      stiffnessScale: 0.55,
      windScale: 1.65,
    }),
  );

  // Overfold Waterfall Drapery (Apoptygma)
  if (options.showAccessory) {
    panels.push(
      buildTubePanel(L, {
        id: 'grecian_apoptygma',
        colorSlot: 'secondary',
        rows: 12,
        cols: 32,
        closedU: true,
        yTop: L.neckBase.y - 0.015,
        yBottom: L.pelvis.y - 0.08,
        profile: (v, theta) => {
          const shoulderProx = Math.abs(Math.sin(theta));
          const cowlDip = v < 0.35 ? -(1 - shoulderProx) * 0.075 * (1 - v / 0.35) : 0;
          const wave = Math.sin(theta * 14) * 0.015 * v;
          const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.072, 0.24, v) + wave;
          const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.068, 0.21, v) + wave;
          return [rx, rz, cowlDip];
        },
        attachRule: (r, _c, _v, theta, p, idx) => {
          if (r === 0 && Math.abs(Math.sin(theta)) > 0.68) {
            return makeShoulderBlendedAttachment(idx, p, L, 1.0);
          }
          return null;
        },
        stiffnessScale: 0.5,
        windScale: 1.8,
      }),
    );
  }

  // Gold shoulder brooches (fibulae) & waist cord
  const rigidMeshes: BuiltGarment['rigidMeshes'] = (Lm, pal) => {
    const g = new THREE.Group();
    const goldMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.35, metalness: 0.45 });
    for (const sPos of [Lm.leftClavicleMid, Lm.rightClavicleMid]) {
      const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 10), goldMat);
      clasp.userData.colorSlot = 'accent';
      clasp.scale.set(1.2, 0.65, 1.2);
      clasp.position.copy(sPos).add(new THREE.Vector3(0, 0.042, 0.01));
      g.add(clasp);
    }
    if (options.showAccessory) {
      const cord = new THREE.Mesh(
        new THREE.TorusGeometry(Lm.waistRadiusX + 0.035, 0.007, 10, 32),
        goldMat,
      );
      cord.userData.colorSlot = 'accent';
      cord.rotation.x = Math.PI / 2;
      cord.scale.set(1, (Lm.waistRadiusZ + 0.035) / (Lm.waistRadiusX + 0.035), 1);
      cord.position.copy(Lm.waist).add(new THREE.Vector3(0, 0.05, 0));
      g.add(cord);
    }
    return g;
  };

  return { panels, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 9. SHOULDER CLOAK & TUNIC (Dramatic Shoulder-Anchored Mantle)
// ============================================================================
function buildShoulderCloak(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const cloakBottom = THREE.MathUtils.lerp(0.55, 0.10, (options.skirtLength - 30) / 70);

  // Inner Belted Tunic
  if (options.showAccessory) {
    panels.push(
      buildTubePanel(L, {
        id: 'cloak_tunic',
        colorSlot: 'secondary',
        rows: 16,
        cols: 28,
        closedU: true,
        yTop: L.neckBase.y - 0.01,
        yBottom: 0.64,
        profile: (v) => {
          const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.03, 0.22, v);
          const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.03, 0.18, v);
          return [rx, rz];
        },
        attachRule: (r, _c, v, _t, p, idx) => {
          if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
          if (v > 0.44 && v < 0.52) {
            return {
              vertexIndex: idx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
              strength: 0.72,
            };
          }
          return null;
        },
        stiffnessScale: 0.9,
        windScale: 0.7,
      }),
    );
  }

  // Dramatic Sweeping Shoulder Cloak (Anchored across Neck & Both Moving Shoulders!)
  panels.push(
    buildTubePanel(L, {
      id: 'shoulder_mantle',
      colorSlot: 'primary',
      rows: 22,
      cols: 34,
      closedU: false,
      angleStart: 0.34,
      angleEnd: Math.PI * 2 - 0.34,
      yTop: L.neckBase.y + 0.01,
      yBottom: cloakBottom,
      profile: (v, theta) => {
        // Broad sculptural flare over shoulders & down the back
        const shoulderSpread = Math.abs(Math.sin(theta)) * 0.04;
        const flare = Math.pow(v, 0.8);
        const fold = Math.sin(theta * 11) * 0.022 * v;
        const rx = THREE.MathUtils.lerp(L.shoulderHalfWidth + 0.05, 0.52, flare) + shoulderSpread + fold;
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.06, 0.44, flare) + fold;
        return [rx, rz, 0, -0.05 * flare];
      },
      attachRule: (r, _c, _v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.72);
        if (r === 2) return makeShoulderBlendedAttachment(idx, p, L, 0.35);
        return null;
      },
      stiffnessScale: 0.95,
      windScale: 1.75,
    }),
  );

  // Brass Cloak Clasp Chain across Clavicles
  const rigidMeshes: BuiltGarment['rigidMeshes'] = (Lm, pal) => {
    const g = new THREE.Group();
    const brassMat = new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.35, metalness: 0.5 });
    for (const sPos of [Lm.leftClavicleMid, Lm.rightClavicleMid]) {
      const brooch = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.01, 16), brassMat);
      brooch.userData.colorSlot = 'trim';
      brooch.rotation.x = Math.PI / 2;
      brooch.position.copy(sPos).add(new THREE.Vector3(0, 0.015, 0.095));
      g.add(brooch);
    }
    return g;
  };

  return { panels, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 10. MODERN SHIRT (Cut, Fit, Long/Short Sleeves, Unbutton 1..7)
// ============================================================================
function buildModernShirt(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  // Generous clearance over chest/bust colliders even in Slim fit so shirt NEVER clips!
  const fitEase = options.fit === 'slim' ? 0.036 : options.fit === 'loose' ? 0.068 : 0.048;
  const unbuttoned = options.unbuttoned;

  panels.push(
    buildTubePanel(L, {
      id: 'modern_shirt_body',
      colorSlot: 'primary',
      weave: 'cotton',
      rows: 18,
      cols: 32,
      closedU: false,
      angleStart: 0.04,
      angleEnd: Math.PI * 2 - 0.04,
      yTop: L.neckBase.y,
      yBottom: L.pelvis.y - 0.14,
      profile: (v, theta) => {
        const btnIdx = Math.min(6, Math.floor(v * 7));
        const isOpen = unbuttoned[btnIdx] ?? false;
        const frontDist = Math.min(Math.abs(theta), Math.abs(theta - Math.PI * 2));
        const openGap = isOpen && frontDist < 0.45 ? (0.45 - frontDist) * 0.14 : 0;
        const rx = THREE.MathUtils.lerp(L.chestRadiusX + fitEase, L.hipRadiusX + fitEase + 0.015, v) + openGap;
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + fitEase + 0.022, L.hipRadiusZ + fitEase + 0.016, v) + openGap * 0.5;
        return [rx, rz];
      },
      attachRule: (r, c, v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.55);
        // Buttoned front placket pins left & right edges cleanly together
        const isEdge = c === 0 || c === 32;
        if (isEdge) {
          const btnIdx = Math.min(6, Math.floor(v * 7));
          if (!unbuttoned[btnIdx]) {
            return {
              vertexIndex: idx,
              frameA: 'torso',
              offsetA: worldToBoneLocal(
                new THREE.Vector3(L.chest.x, p.y, p.z),
                L.chest,
                L.torsoQuat,
              ),
              strength: 0.78,
            };
          }
        }
        return null;
      },
      stiffnessScale: 1.05,
      windScale: 0.95,
    }),
  );

  // Shirt Folded Collar
  panels.push(
    buildTubePanel(L, {
      id: 'modern_shirt_collar',
      colorSlot: 'secondary',
      rows: 4,
      cols: 20,
      closedU: false,
      angleStart: 0.28,
      angleEnd: Math.PI * 2 - 0.28,
      yTop: L.neckBase.y + 0.042,
      yBottom: L.neckBase.y - 0.015,
      profile: (v) => [THREE.MathUtils.lerp(0.062, 0.088, v), THREE.MathUtils.lerp(0.064, 0.09, v)],
      attachRule: (r, _c, _v, _t, p, idx) => makeShoulderBlendedAttachment(idx, p, L, r <= 1 ? 1.0 : 0.6),
      stiffnessScale: 2.0,
      windScale: 0.15,
    }),
  );

  // Sleeves (Long or Short)
  const lenRatio = options.sleeveLength === 'short' ? 0.36 : 0.95;
  const full = options.fit === 'slim' ? 0.88 : options.fit === 'loose' ? 1.18 : 1.0;
  panels.push(
    buildSleevePanel(L, {
      id: 'shirt_sleeve_l',
      side: 'left',
      colorSlot: 'primary',
      style: 'fitted',
      lengthRatio: lenRatio,
      fullness: full,
      stiffnessScale: 1.0,
      windScale: 0.8,
    }),
    buildSleevePanel(L, {
      id: 'shirt_sleeve_r',
      side: 'right',
      colorSlot: 'primary',
      style: 'fitted',
      lengthRatio: lenRatio,
      fullness: full,
      stiffnessScale: 1.0,
      windScale: 0.8,
    }),
  );

  return { panels, extraColliders: () => [] };
}

// ============================================================================
// 11. TRENCH COAT (Belted Lapel Outerwear)
// ============================================================================
function buildTrenchCoat(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const hemY = THREE.MathUtils.lerp(0.68, 0.22, (options.skirtLength - 30) / 70);

  panels.push(
    buildTubePanel(L, {
      id: 'trench_coat_body',
      colorSlot: 'primary',
      rows: 22,
      cols: 34,
      closedU: false,
      angleStart: 0.08,
      angleEnd: Math.PI * 2 - 0.08,
      yTop: L.neckBase.y + 0.01,
      yBottom: hemY,
      profile: (v, theta) => {
        const y = THREE.MathUtils.lerp(L.neckBase.y + 0.01, hemY, v);
        const waistPinch = options.showAccessory ? Math.exp(-Math.pow((y - L.waist.y) / 0.07, 2)) * 0.045 : 0;
        const flare = Math.max(0, (L.waist.y - y) / Math.max(0.2, L.waist.y - hemY));
        const fold = Math.sin(theta * 12) * 0.014 * flare;
        const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.052, 0.34, flare) - waistPinch + fold;
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.052, 0.28, flare) - waistPinch + fold;
        return [rx, rz];
      },
      attachRule: (r, _c, v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.65);
        const y = THREE.MathUtils.lerp(L.neckBase.y + 0.01, hemY, v);
        if (options.showAccessory && Math.abs(y - L.waist.y) < 0.03) {
          return {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: 0.78,
          };
        }
        return null;
      },
      stiffnessScale: 1.5,
      windScale: 0.9,
    }),
  );

  // Coat sleeves
  panels.push(
    buildSleevePanel(L, {
      id: 'coat_sleeve_l',
      side: 'left',
      colorSlot: 'primary',
      style: 'fitted',
      lengthRatio: 0.96,
      fullness: 1.18,
      stiffnessScale: 1.4,
      windScale: 0.6,
    }),
    buildSleevePanel(L, {
      id: 'coat_sleeve_r',
      side: 'right',
      colorSlot: 'primary',
      style: 'fitted',
      lengthRatio: 0.96,
      fullness: 1.18,
      stiffnessScale: 1.4,
      windScale: 0.6,
    }),
  );

  // Rigid leather waist belt & buckle
  const rigidMeshes: BuiltGarment['rigidMeshes'] = options.showAccessory
    ? (Lm, pal) => {
        const g = new THREE.Group();
        const beltMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.55 });
        const belt = new THREE.Mesh(
          new THREE.CylinderGeometry(Lm.waistRadiusX + 0.042, Lm.waistRadiusX + 0.044, 0.046, 32, 1, true),
          beltMat,
        );
        belt.userData.colorSlot = 'accent';
        belt.scale.set(1, 1, (Lm.waistRadiusZ + 0.042) / (Lm.waistRadiusX + 0.042));
        belt.position.copy(Lm.waist);
        belt.quaternion.copy(Lm.pelvisQuat);
        g.add(belt);
        return g;
      }
    : undefined;

  return { panels, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 12. DOWN JACKET (Quilted Puffer Baffles & Stand Collar)
// ============================================================================
function buildDownJacket(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];

  panels.push(
    buildTubePanel(L, {
      id: 'down_jacket_body',
      colorSlot: 'primary',
      rows: 20,
      cols: 30,
      closedU: true,
      yTop: L.neckBase.y + 0.055,
      yBottom: L.pelvis.y - 0.10,
      profile: (v) => {
        if (v < 0.14) {
          // Puffy stand collar
          return [0.088, 0.092];
        }
        const baffle = Math.abs(Math.sin(v * Math.PI * 6)) * 0.026;
        const rx = THREE.MathUtils.lerp(L.chestRadiusX + 0.068, L.hipRadiusX + 0.055, v) + baffle;
        const rz = THREE.MathUtils.lerp(L.chestRadiusZ + 0.072, L.hipRadiusZ + 0.058, v) + baffle;
        return [rx, rz];
      },
      attachRule: (r, _c, v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        if (v < 0.25) return makeShoulderBlendedAttachment(idx, p, L, 0.65);
        return {
          vertexIndex: idx,
          frameA: 'torso',
          offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
          strength: 0.22,
        };
      },
      stiffnessScale: 1.85,
      windScale: 0.45,
    }),
  );

  panels.push(
    buildSleevePanel(L, {
      id: 'puffer_sleeve_l',
      side: 'left',
      colorSlot: 'primary',
      style: 'puffer',
      lengthRatio: 0.96,
      fullness: options.sleeveFullness * 1.1,
      stiffnessScale: 1.65,
      windScale: 0.4,
    }),
    buildSleevePanel(L, {
      id: 'puffer_sleeve_r',
      side: 'right',
      colorSlot: 'primary',
      style: 'puffer',
      lengthRatio: 0.96,
      fullness: options.sleeveFullness * 1.1,
      stiffnessScale: 1.65,
      windScale: 0.4,
    }),
  );

  return { panels, extraColliders: () => [] };
}

// ============================================================================
// 13. PLEATED SKIRT (Knife-Pleated Skirt with Adjustable Length & Volume)
// ============================================================================
function buildPleatedSkirt(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const lenRatio = (options.skirtLength - 30) / 70;
  const hemY = THREE.MathUtils.lerp(0.60, 0.14, lenRatio);
  const vol = options.skirtVolume;

  const panel = buildTubePanel(L, {
    id: 'pleated_skirt',
    colorSlot: 'primary',
    rows: 18,
    cols: 44,
    closedU: true,
    yTop: L.waist.y + 0.01,
    yBottom: hemY,
    profile: (v, theta) => {
      // Sharp accordion knife pleats!
      const saw = Math.asin(Math.sin(theta * 22)) / (Math.PI / 2);
      const pleatAmp = (0.008 + 0.024 * v) * vol;
      const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.02, 0.28 * vol + 0.12 * lenRatio, v) + saw * pleatAmp;
      const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.02, 0.25 * vol + 0.10 * lenRatio, v) + saw * pleatAmp;
      return [rx, rz];
    },
    attachRule: (r, _c, _v, _t, p, idx) =>
      r <= 1
        ? {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: r === 0 ? 1.0 : 0.6,
          }
        : null,
    stiffnessScale: 1.35,
    windScale: 1.55,
  });

  return { panels: [panel], extraColliders: () => [] };
}

// ============================================================================
// 14. LONG SKIRT (Fluid A-Line Maxi Skirt)
// ============================================================================
function buildLongSkirt(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.46, 0.07, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  const panel = buildTubePanel(L, {
    id: 'long_skirt',
    colorSlot: 'primary',
    rows: 22,
    cols: 36,
    closedU: true,
    yTop: L.waist.y + 0.01,
    yBottom: hemY,
    profile: (v, theta) => {
      const wave = Math.sin(theta * 12) * 0.014 * v;
      const rx = THREE.MathUtils.lerp(L.waistRadiusX + 0.02, 0.34 * vol, Math.pow(v, 0.85)) + wave;
      const rz = THREE.MathUtils.lerp(L.waistRadiusZ + 0.02, 0.30 * vol, Math.pow(v, 0.85)) + wave;
      return [rx, rz];
    },
    attachRule: (r, _c, _v, _t, p, idx) =>
      r === 0
        ? {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: 1.0,
          }
        : null,
    stiffnessScale: 0.72,
    windScale: 1.65,
  });

  return { panels: [panel], extraColliders: () => [] };
}

// ============================================================================
// 15. WIDE TROUSERS (Belted Wide-Leg Trousers)
// ============================================================================
function buildWideTrousers(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels = buildTrousersPanels(L, 'primary', options.fit, L.waist.y + 0.02, 0.06);

  const rigidMeshes: BuiltGarment['rigidMeshes'] = options.showAccessory
    ? (Lm, pal) => {
        const g = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.55 });
        const belt = new THREE.Mesh(
          new THREE.CylinderGeometry(Lm.waistRadiusX + 0.028, Lm.waistRadiusX + 0.028, 0.036, 32, 1, true),
          mat,
        );
        belt.userData.colorSlot = 'accent';
        belt.scale.set(1, 1, (Lm.waistRadiusZ + 0.028) / (Lm.waistRadiusX + 0.028));
        belt.position.copy(Lm.waist).add(new THREE.Vector3(0, 0.01, 0));
        belt.quaternion.copy(Lm.pelvisQuat);
        g.add(belt);
        return g;
      }
    : undefined;

  return { panels, extraColliders: () => [], rigidMeshes };
}
