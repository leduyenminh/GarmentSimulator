import * as THREE from 'three';
import { BodyCollider, RigLandmarks } from './mannequinRig';
import {
  BONE_FRAME_INDEX,
  BoneFrameId,
  BoneTransportSpec,
  BuiltGarment,
  ClothPanelSpec,
  SeamStitchSpec,
  VertexAttachment,
} from './clothSolver';
import { FabricWeaveType, PatternKey } from './fabricMaterials';
import {
  sampleArmRadius,
  sampleLegRadius,
  sampleShoulderRidgeY,
  sampleTrunkSurface,
} from './humanBodyMesh';
import { GarmentId, GarmentOptions } from '../types/simulator';

// ============================================================================
// Core Topology & Pose-Mapping Helpers
// ============================================================================

function createGridTopology(rows: number, cols: number, closedU: boolean) {
  const indices: number[] = [];
  const stretchEdges: number[] = [];
  const shearEdges: number[] = [];
  const stride = closedU ? cols : cols + 1;

  const idx = (r: number, c: number) => r * stride + (closedU ? ((c % cols) + cols) % cols : c);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = idx(r, c);
      const b = idx(r, c + 1);
      const d = idx(r + 1, c);
      const e = idx(r + 1, c + 1);

      // Consistent outward CCW winding for panels going top->bottom (r increases as y decreases)
      // and left->right along u (theta increasing from -X -> +Z -> +X on front, or +X -> -Z -> -X on back)
      indices.push(a, d, b);
      indices.push(b, d, e);

      // Structural warp & weft (inextensible)
      stretchEdges.push(a, b);
      stretchEdges.push(a, d);
      // 45-degree bias shear (anisotropic woven compliance for natural 3D body wrapping!)
      shearEdges.push(a, e);
      shearEdges.push(b, d);
    }
    if (!closedU) {
      stretchEdges.push(idx(r, cols), idx(r + 1, cols));
    }
  }
  for (let c = 0; c < cols; c++) {
    stretchEdges.push(idx(rows, c), idx(rows, c + 1));
  }

  return { indices, stretchEdges, shearEdges, stride };
}

function worldToBoneLocal(
  worldPos: THREE.Vector3,
  framePos: THREE.Vector3,
  frameQuat: THREE.Quaternion,
): [number, number, number] {
  const v = worldPos.clone().sub(framePos).applyQuaternion(frameQuat.clone().invert());
  return [v.x, v.y, v.z];
}

/**
 * Map a neutral bind-pose anatomical torso coordinate (bx, by, bz) smoothly into the
 * current posed mannequin frame (respecting pelvis tilt, spine bend/twist, and clavicle elevation/width!).
 * In Stand pose this is the exact identity mapping.
 */
function bindTorsoToWorld(L: RigLandmarks, bx: number, by: number, bz: number): THREE.Vector3 {
  const isMens = L.cut === 'mens';
  const baseShoulderX = isMens ? 0.198 : 0.168;
  const baseShoulderY = isMens ? 1.368 : 1.352;

  const pChest = new THREE.Vector3(bx, by - 1.25, bz).applyQuaternion(L.torsoQuat).add(L.chest);
  const pPelvis = new THREE.Vector3(bx, by - 0.89, bz).applyQuaternion(L.pelvisQuat).add(L.pelvis);

  const torsoBlend = THREE.MathUtils.smoothstep(by, 0.90, 1.08);
  const out = pPelvis.lerp(pChest, torsoBlend);

  // Smooth clavicle offset transfer on upper shoulder & trapezius region (y = 1.27..1.43)
  if (by >= 1.27 && Math.abs(bx) > 0.048) {
    const isLeft = bx >= 0;
    const sBind = new THREE.Vector3(isLeft ? baseShoulderX : -baseShoulderX, baseShoulderY, -0.006);
    const sRigid = sBind.clone().sub(new THREE.Vector3(0, 1.25, 0)).applyQuaternion(L.torsoQuat).add(L.chest);
    const sActual = isLeft ? L.leftShoulder : L.rightShoulder;
    const delta = sActual.clone().sub(sRigid);
    const yFac = THREE.MathUtils.clamp(1 - Math.abs(by - 1.36) / 0.10, 0, 1);
    const xFac = THREE.MathUtils.clamp((Math.abs(bx) - 0.048) / (baseShoulderX - 0.048), 0, 1);
    out.addScaledVector(delta, yFac * xFac * 0.92);
  }

  return out;
}

/** Map a bind-pose point with given leg bone (left/right thigh & shin) cleanly into current posed world coords */
function bindLegToWorld(
  L: RigLandmarks,
  side: 'left' | 'right',
  bx: number,
  by: number,
  bz: number,
): THREE.Vector3 {
  const isLeft = side === 'left';
  const hipBindX = isLeft ? 0.092 : -0.092;
  const hipBindY = 0.86;
  const thighLen = 0.40;
  const shinLen = 0.39;
  const kneeBindY = hipBindY - thighLen;

  const hip = isLeft ? L.leftHip : L.rightHip;
  const knee = isLeft ? L.leftKnee : L.rightKnee;
  const ankle = isLeft ? L.leftAnkle : L.rightAnkle;

  // Pelvis-region upper hip blends smoothly into posed thigh->knee->ankle frame
  if (by >= hipBindY) {
    return bindTorsoToWorld(L, bx, by, bz);
  }

  const localX = bx - hipBindX;
  const localZ = bz;

  // Compute local orthonormal frame along posed leg axis
  let center: THREE.Vector3;
  let axis: THREE.Vector3;
  if (by >= kneeBindY) {
    const t = THREE.MathUtils.clamp((hipBindY - by) / thighLen, 0, 1);
    center = hip.clone().lerp(knee, t);
    axis = knee.clone().sub(hip).normalize();
  } else {
    const t = THREE.MathUtils.clamp((kneeBindY - by) / shinLen, 0, 1);
    center = knee.clone().lerp(ankle, t);
    axis = ankle.clone().sub(knee).normalize();
  }

  // Right-handed frame: +X lateral, +Z front, -Y down along leg axis
  const refRight = new THREE.Vector3(1, 0, 0).applyQuaternion(isLeft ? L.leftThighQuat : L.rightThighQuat);
  const frontAxis = new THREE.Vector3().crossVectors(refRight, axis).normalize();
  if (frontAxis.z < -0.5) frontAxis.negate();
  const rightAxis = new THREE.Vector3().crossVectors(axis, frontAxis).normalize();
  if (rightAxis.x < 0) rightAxis.negate();

  const legPt = center.addScaledVector(rightAxis, localX).addScaledVector(frontAxis, localZ);

  // Smoothly blend top of thigh (y = 0.76..0.86) with pelvis frame so hip/glutes stay continuous
  if (by > 0.76) {
    const blend = THREE.MathUtils.smoothstep(by, 0.76, hipBindY);
    const pelvPt = bindTorsoToWorld(L, bx, by, bz);
    return legPt.lerp(pelvPt, blend);
  }
  return legPt;
}

function makeShoulderBlendedAttachment(
  vertexIndex: number,
  worldPos: THREE.Vector3,
  L: RigLandmarks,
  strength: number,
): VertexAttachment {
  const sinRatio = THREE.MathUtils.clamp(
    (worldPos.x - L.neckBase.x) / Math.max(0.08, L.shoulderHalfWidth),
    -1,
    1,
  );
  const absSide = Math.abs(sinRatio);
  const isLeft = sinRatio >= 0;
  const shoulderFrame: BoneFrameId = isLeft ? 'leftShoulder' : 'rightShoulder';
  const shoulderPos = isLeft ? L.leftShoulder : L.rightShoulder;

  return {
    vertexIndex,
    frameA: 'neck',
    offsetA: worldToBoneLocal(worldPos, L.neckBase, L.torsoQuat),
    frameB: shoulderFrame,
    offsetB: worldToBoneLocal(worldPos, shoulderPos, L.torsoQuat),
    blendB: THREE.MathUtils.smoothstep(absSide, 0.15, 0.92),
    strength,
  };
}

// ============================================================================
// CORE BUILDER A: True Tailored Bodice + Sloped Shoulders + Real Armholes
//                 + 1-to-1 Sewn Sleeves (Zero Floating Boxes / Zero Bags!)
// ============================================================================

type SleeveStyle =
  | 'fitted'
  | 'wide_straight'
  | 'hanging_rectangular'
  | 'bell_curved'
  | 'puff_gigot'
  | 'puffer';

interface TailoredTopConfig {
  idPrefix: string;
  colorSlot: ClothPanelSpec['colorSlot'];
  sleeveColorSlot?: ClothPanelSpec['colorSlot'];
  weave: FabricWeaveType;
  bodyPattern?: PatternKey;
  sleevePattern?: PatternKey;
  /** Hem Y in bind pose (e.g. 0.74 for shirt, 0.16 for robe, 1.15 for cropped jeogori) */
  yBottom: number;
  /** Armpit height in bind pose (default 1.215 for fitted, 1.18 for wide traditional) */
  armpitY?: number;
  /** Split front down center into front_left & front_right panels (for shirt buttons, open robes, wrap kimono) */
  splitFront: 'closed' | 'buttons' | 'open' | 'wrap';
  /** For splitFront='buttons': 7-element boolean array (true = open) */
  unbuttoned?: boolean[];
  /** For splitFront='open': horizontal gap width in meters at front center (e.g. 0.035 for Nhật Bình/Haori) */
  openFrontGap?: number;
  /** For splitFront='wrap': cross-wrap front overlap (Kimono, Yukata, Hanfu, Hanbok) */
  wrapOverlap?: number;
  /** Optional side slit Y (below this Y, front & back side seams stay OPEN — e.g. Áo Dài tà!) */
  sideSlitY?: number;
  /** Tailoring ease in meters at chest, waist, hips, hem */
  chestEase: number;
  waistEase: number;
  hipEase: number;
  /** Extra skirt/robe flare below waist/hip (0 for fitted shirt, 0.12 for A-line robe) */
  hemFlareX?: number;
  hemFlareZ?: number;
  /** Front neckline depth below neckBase (0.015 for high/buttoned, 0.055 for open V, 0.075 for kimono Y) */
  frontNeckDrop: number;
  backNeckDrop?: number;
  /** Neck opening width fraction of shoulder span (default 0.30) */
  neckWidthFrac?: number;
  /** Optional rectangular collar cut (Nhật Bình) */
  rectangularNeck?: boolean;
  /** Optional curved shirttail hem */
  shirttailHem?: boolean;
  /** Optional horizontal waist belt cinch */
  waistBeltY?: number;
  waistBeltStrength?: number;
  /** Optional quilted horizontal baffle ribs (Down Jacket) */
  quiltedBaffles?: boolean;
  /** Optional standing or folded collar sewn 1-to-1 to the neckline */
  collar?: {
    type: 'folded_shirt' | 'mandarin' | 'kimono_eri' | 'hanbok_dongjeong' | 'stand_puffer' | 'trench_lapel';
    colorSlot: ClothPanelSpec['colorSlot'];
    weave?: FabricWeaveType;
    height?: number;
  };
  /** Sleeves (omitted for sleeveless garments) */
  sleeves?: {
    style: SleeveStyle;
    lengthRatio: number;
    fullness: number;
    hangingDrop?: number;
    stiffnessScale?: number;
    windScale?: number;
  };
  /** Vertical rows below armpit (default 16..24) */
  bodyRows?: number;
  /** Horizontal half-columns per front/back half (default 10 => 40 around torso!) */
  colsHalf?: number;
  stiffnessScale?: number;
  windScale?: number;
  tailorShrink?: number;
  layer?: number;
  skinOffset?: number;
  ignoreColliderTags?: string[];
}

interface BodiceResult {
  panels: ClothPanelSpec[];
  stitches: SeamStitchSpec[];
}

function buildTailoredTop(L: RigLandmarks, cfg: TailoredTopConfig): BodiceResult {
  const cut = L.cut;
  const isMens = cut === 'mens';
  const baseShoulderX = isMens ? 0.198 : 0.168;
  const neckBaseY = 1.412;
  const armpitY = cfg.armpitY ?? 1.215;

  const armholeRows = 8; // 8 rows from shoulder seam to armpit => 16-vertex closed armhole loop!
  const bodyRows = cfg.bodyRows ?? (cfg.yBottom < 0.55 ? 22 : cfg.yBottom < 0.90 ? 16 : 10);
  const totalRows = armholeRows + bodyRows;
  const colsHalf = cfg.colsHalf ?? 10;
  const neckCols = Math.max(2, Math.round(colsHalf * (cfg.neckWidthFrac ?? 0.32)));
  const neckRadX = isMens ? 0.058 : 0.050;
  // Shoulder seam extends slightly past deltoid edge so sleeve cap joins anatomically at acromion!
  const shoulderEndX = baseShoulderX + (cfg.sleeves?.style === 'wide_straight' || cfg.sleeves?.style === 'hanging_rectangular' ? 0.018 : 0.008);
  const topEase = Math.max(0.008, Math.min(0.016, cfg.chestEase * 0.72));

  // Compute tailored radial ease at any bind-pose height y (smoothly hugging chest, waist, and hips!)
  const evalEase = (y: number, theta: number): [number, number] => {
    let easeX: number;
    let easeZ: number;
    if (y >= 1.23) {
      easeX = cfg.chestEase;
      easeZ = cfg.chestEase;
    } else if (y >= 1.04) {
      const t = (1.23 - y) / 0.19;
      const st = t * t * (3 - 2 * t);
      easeX = THREE.MathUtils.lerp(cfg.chestEase, cfg.waistEase, st);
      easeZ = THREE.MathUtils.lerp(cfg.chestEase, cfg.waistEase, st);
    } else if (y >= 0.87) {
      const t = (1.04 - y) / 0.17;
      const st = t * t * (3 - 2 * t);
      easeX = THREE.MathUtils.lerp(cfg.waistEase, cfg.hipEase, st);
      easeZ = THREE.MathUtils.lerp(cfg.waistEase, cfg.hipEase, st);
    } else {
      easeX = cfg.hipEase;
      easeZ = cfg.hipEase;
    }

    // Optional A-line flare below waist/chest
    const flareStartY = cfg.waistBeltY ?? 1.03;
    if (y < flareStartY && (cfg.hemFlareX || cfg.hemFlareZ)) {
      const ft = THREE.MathUtils.clamp((flareStartY - y) / Math.max(0.15, flareStartY - cfg.yBottom), 0, 1);
      const flarePow = Math.pow(ft, 0.88);
      easeX += (cfg.hemFlareX ?? 0) * flarePow;
      easeZ += (cfg.hemFlareZ ?? 0) * flarePow;
      // Subtle organic drape wave on wide lower robes/skirts so gravity buckles smoothly
      const wave = Math.sin(theta * 9) * 0.006 * flarePow;
      easeX += wave;
      easeZ += wave;
    }

    // Optional waist belt gentle cinch
    if (cfg.waistBeltY !== undefined) {
      const dBelt = Math.abs(y - cfg.waistBeltY);
      if (dBelt < 0.09) {
        const pinch = Math.exp(-Math.pow(dBelt / 0.045, 2));
        easeX = THREE.MathUtils.lerp(easeX, 0.011, pinch * 0.72);
        easeZ = THREE.MathUtils.lerp(easeZ, 0.011, pinch * 0.72);
      }
    }

    // Optional horizontal quilted puffer baffles
    if (cfg.quiltedBaffles && y < 1.35) {
      const baffle = Math.pow(Math.abs(Math.sin((1.35 - y) * 24)), 0.75) * 0.016;
      easeX += baffle;
      easeZ += baffle;
    }

    return [easeX, easeZ];
  };

  /**
   * Evaluate exact 3D bind-pose point on Front (sideDir = +1) or Back (sideDir = -1)
   * for normalized width s in [-1..+1] (s=-1 right, s=0 center, s=+1 left)
   * and row r in [0..totalRows].
   */
  const evalBodicePoint = (
    isFront: boolean,
    r: number,
    colSigned: number, // -colsHalf .. +colsHalf
    frontEdgeSide?: 'left' | 'right', // for splitFront='open' or 'wrap'
  ): THREE.Vector3 => {
    const absCol = Math.abs(colSigned);
    const signX = colSigned >= 0 ? 1 : -1;
    const sAbs = absCol / colsHalf; // 0 at center, 1 at side seam/armhole

    // Compute top-row (r=0) anatomical position: Neckline (absCol < neckCols) vs Shoulder Seam (absCol >= neckCols)
    let topX: number;
    let topY: number;
    let topZ: number;
    const shoulderRidgeZ = -0.006;

    if (absCol >= neckCols) {
      const shT = (absCol - neckCols) / Math.max(1, colsHalf - neckCols);
      topX = signX * THREE.MathUtils.lerp(neckRadX, shoulderEndX, shT);
      topY = sampleShoulderRidgeY(cut, Math.abs(topX)) + topEase;
      topZ = shoulderRidgeZ;
    } else {
      const nT = absCol / Math.max(1, neckCols); // 0 at center, 1 at neck side
      topX = signX * neckRadX * nT;
      if (isFront) {
        const dropProfile = cfg.rectangularNeck
          ? 1.0
          : Math.cos(nT * Math.PI * 0.5);
        topY = neckBaseY - cfg.frontNeckDrop * dropProfile;
        // Sample exact chest/collarbone surface at this neckline height!
        const surf = sampleTrunkSurface(cut, Math.min(1.405, topY), signX * nT * Math.PI * 0.48);
        topX = surf.x + surf.nx * (topEase * 0.9);
        topZ = surf.z + surf.nz * (topEase * 0.9);
        // Smoothly meet shoulder ridge at nT -> 1
        if (nT > 0.7) {
          const blend = (nT - 0.7) / 0.3;
          const ridgeY = sampleShoulderRidgeY(cut, neckRadX) + topEase;
          topY = THREE.MathUtils.lerp(topY, ridgeY, blend * 0.5);
          topZ = THREE.MathUtils.lerp(topZ, shoulderRidgeZ, blend * 0.45);
        }
      } else {
        const backDrop = cfg.backNeckDrop ?? 0.012;
        topY = neckBaseY + 0.006 - backDrop * Math.cos(nT * Math.PI * 0.5);
        const surf = sampleTrunkSurface(cut, Math.min(1.41, topY), Math.PI - signX * nT * Math.PI * 0.48);
        topX = surf.x + surf.nx * (topEase * 0.9);
        topZ = surf.z + surf.nz * (topEase * 0.9);
      }
    }

    // Bottom hem Y (with optional curved shirttail hem)
    let hemY = cfg.yBottom;
    if (cfg.shirttailHem) {
      hemY += Math.pow(sAbs, 2.2) * 0.055;
    }

    // Row height y
    let y: number;
    if (r <= armholeRows) {
      const uArm = r / armholeRows;
      // Smooth curved armhole progression from topY down to armpitY
      y = THREE.MathUtils.lerp(topY, armpitY, Math.pow(uArm, 0.95));
    } else {
      const uBody = (r - armholeRows) / Math.max(1, bodyRows);
      y = THREE.MathUtils.lerp(armpitY, hemY, uBody);
    }

    // Angle theta around torso (Front: -PI/2..+PI/2, Back: +PI/2..+3PI/2)
    let theta: number;
    if (isFront) {
      let sEff = colSigned / colsHalf; // -1..+1
      // Open-front gap (Nhật Bình / Haori) or wrap overlap (Kimono / Yukata / Hanfu)
      if (frontEdgeSide && cfg.splitFront === 'open' && cfg.openFrontGap) {
        const gapFrac = cfg.openFrontGap / Math.max(0.12, L.chestRadiusX);
        if (frontEdgeSide === 'left') {
          sEff = THREE.MathUtils.lerp(gapFrac, 1.0, sAbs);
        } else {
          sEff = -THREE.MathUtils.lerp(gapFrac, 1.0, sAbs);
        }
      } else if (frontEdgeSide && cfg.splitFront === 'wrap' && cfg.wrapOverlap) {
        const ovFrac = cfg.wrapOverlap;
        // Authentic left-over-right wrap (left panel crosses slightly past center to -X, right tucks under!)
        if (frontEdgeSide === 'left') {
          sEff = THREE.MathUtils.lerp(-ovFrac, 1.0, sAbs);
        } else {
          sEff = -THREE.MathUtils.lerp(-ovFrac * 0.65, 1.0, sAbs);
        }
      }
      theta = sEff * (Math.PI * 0.5);
    } else {
      // Back: colSigned = +colsHalf (left side +X) -> theta = +PI/2, colSigned = 0 (back center -Z) -> PI, colSigned = -colsHalf (right side -X) -> 3PI/2
      theta = Math.PI - (colSigned / colsHalf) * (Math.PI * 0.5);
    }

    // Sample EXACT human trunk anatomy at (y, theta)
    const surfY = THREE.MathUtils.clamp(y, 0.77, 1.41);
    const surf = sampleTrunkSurface(cut, surfY, theta);
    const [easeX, easeZ] = evalEase(y, theta);

    // Extra subtle layer clearance for outer left wrap lapel over inner right wrap
    let wrapZBoost = 0;
    if (isFront && cfg.splitFront === 'wrap' && frontEdgeSide === 'left' && sAbs < 0.45) {
      wrapZBoost = 0.008 * (1 - sAbs / 0.45);
    }

    // Below pelvis floor (y < 0.77), preserve hip cross-section + flare cleanly (for long robes/Áo Dài!)
    let bx: number;
    let bz: number;
    if (y >= 0.77) {
      bx = surf.x + surf.nx * easeX;
      bz = surf.z + surf.nz * easeZ + wrapZBoost;
    } else {
      const hipSurf = sampleTrunkSurface(cut, 0.84, theta);
      bx = hipSurf.x + hipSurf.nx * easeX;
      bz = hipSurf.z + hipSurf.nz * easeZ + wrapZBoost;
    }

    // Blend upper shoulder/armhole rows smoothly into the exact shoulder ridge seam (r = 0)!
    if (r === 0) {
      if (isFront && frontEdgeSide && cfg.splitFront === 'open' && cfg.openFrontGap && absCol < neckCols) {
        return new THREE.Vector3(bx, topY, bz);
      }
      return new THREE.Vector3(topX, topY, topZ);
    }

    if (r < armholeRows) {
      const uArm = r / armholeRows;
      // Smoothly transition from shoulder ridge (z = -0.006) down onto the chest/back contour!
      const ridgeBlend = Math.pow(1 - uArm, 1.65);

      // For outer armhole edge (sAbs === 1), curve smoothly around the deltoid/armhole opening!
      if (absCol === colsHalf) {
        const armholeCurve = Math.sin(uArm * Math.PI);
        const deltoidX = signX * THREE.MathUtils.lerp(shoulderEndX, surf.rx + easeX, Math.pow(uArm, 1.15));
        // Slight outward anatomical armhole curvature: front bows +Z, back bows -Z around the upper arm!
        const armDepth = (isFront ? 1 : -1) * (0.044 + cfg.chestEase * 0.35) * Math.pow(armholeCurve, 0.85);
        bx = deltoidX;
        bz = shoulderRidgeZ + armDepth;
      } else if (absCol >= neckCols) {
        bx = THREE.MathUtils.lerp(bx, topX, ridgeBlend * 0.82);
        bz = THREE.MathUtils.lerp(bz, topZ, ridgeBlend * 0.90);
      } else {
        // Near neckline: blend smoothly onto the exact collarbone/chest/nape surface
        bx = THREE.MathUtils.lerp(bx, topX, ridgeBlend * 0.6);
        bz = THREE.MathUtils.lerp(bz, topZ, ridgeBlend * 0.65);
      }
    }

    // Subtle organic drape micro-seed on lower torso so gravity creates realistic soft folds
    if (r > armholeRows + 1) {
      const vLow = (r - armholeRows) / Math.max(1, bodyRows);
      const seed = (Math.sin(theta * 7 + vLow * 3.5) * 0.0014 + Math.cos(theta * 11 - vLow * 2.5) * 0.0009) * vLow;
      bx += surf.nx * seed;
      bz += surf.nz * seed;
    }

    return new THREE.Vector3(bx, y, bz);
  };

  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const layer = cfg.layer ?? 1;
  const skinOffset = cfg.skinOffset ?? (layer === 0 ? 0.0048 : 0.0062);

  // Helper to assign smooth incremental pose-delta bone transport per bodice vertex
  // (0 force when still; smoothly carries shoulder/armhole/chest/waist with rapid pose changes!)
  const assignBodiceTransport = (
    bt: BoneTransportSpec,
    vIdx: number,
    r: number,
    colSigned: number,
    bindY: number,
  ) => {
    const absCol = Math.abs(colSigned);
    const isLeft = colSigned >= 0;
    const shIdx = isLeft ? BONE_FRAME_INDEX.leftShoulder : BONE_FRAME_INDEX.rightShoulder;
    if (r <= armholeRows && absCol >= neckCols) {
      // Shoulder & armhole zone follows clavicle elevation/protraction cleanly (Shrug / Arm Up / Crossed!)
      const shBlend = THREE.MathUtils.smoothstep(absCol, neckCols, colsHalf);
      bt.frameA[vIdx] = BONE_FRAME_INDEX.torso;
      bt.frameB[vIdx] = shIdx;
      bt.blendB[vIdx] = shBlend;
      const armRowFactor = r <= 2 ? 0.68 : THREE.MathUtils.lerp(0.68, 0.56, r / armholeRows);
      bt.follow[vIdx] = THREE.MathUtils.lerp(0.36, armRowFactor, shBlend);
    } else if (bindY >= 0.86) {
      // Upper chest -> waist -> hip smooth torso/pelvis blend
      const pelvisBlend = 1 - THREE.MathUtils.smoothstep(bindY, 0.90, 1.12);
      bt.frameA[vIdx] = BONE_FRAME_INDEX.torso;
      bt.frameB[vIdx] = BONE_FRAME_INDEX.pelvis;
      bt.blendB[vIdx] = pelvisBlend;
      bt.follow[vIdx] = THREE.MathUtils.lerp(0.30, 0.24, pelvisBlend);
    } else {
      // Lower skirt/robe tails below hips stay free for dynamic swing!
      bt.frameA[vIdx] = BONE_FRAME_INDEX.pelvis;
      bt.frameB[vIdx] = BONE_FRAME_INDEX.pelvis;
      bt.blendB[vIdx] = 0;
      bt.follow[vIdx] = THREE.MathUtils.clamp((bindY - 0.72) / 0.14, 0, 1) * 0.20;
    }
  };

  // Build Back Panel (single continuous back panel, col index 0 = left +X .. 2*colsHalf = right -X so outward normal is -Z!)
  const backCols = colsHalf * 2;
  const backTopo = createGridTopology(totalRows, backCols, false);
  const backPos: number[] = [];
  const backUvs: number[] = [];
  const backInvMass: number[] = [];
  const backAtts: VertexAttachment[] = [];
  const backVertCount = (totalRows + 1) * backTopo.stride;
  const backBT: BoneTransportSpec = {
    frameA: new Uint8Array(backVertCount),
    frameB: new Uint8Array(backVertCount),
    blendB: new Float32Array(backVertCount),
    follow: new Float32Array(backVertCount),
  };

  for (let r = 0; r <= totalRows; r++) {
    const v = r / totalRows;
    for (let c = 0; c <= backCols; c++) {
      // c = 0 -> left (+colsHalf), c = backCols -> right (-colsHalf)
      const colSigned = colsHalf - c;
      const bindPt = evalBodicePoint(false, r, colSigned);
      const wp = bindTorsoToWorld(L, bindPt.x, bindPt.y, bindPt.z);
      const vIdx = r * backTopo.stride + c;
      backPos.push(wp.x, wp.y, wp.z);
      backUvs.push(THREE.MathUtils.lerp(0.25, 0.75, c / backCols), v);
      assignBodiceTransport(backBT, vIdx, r, colSigned, bindPt.y);

      // Minimal physically realistic back-of-neck nape tack ONLY (keeps garment centered during extreme poses,
      // while leaving shoulders, chest, bust, waist, and sleeves 100% FREE to drape physically!)
      let att: VertexAttachment | null = null;
      if (r === 0 && Math.abs(colSigned) <= Math.max(1, Math.floor(neckCols * 0.7))) {
        att = {
          vertexIndex: vIdx,
          frameA: 'neck',
          offsetA: worldToBoneLocal(wp, L.neckBase, L.torsoQuat),
          strength: 0.78,
        };
      } else if (cfg.splitFront === 'open' && r === 0 && Math.abs(colSigned) <= neckCols + 1) {
        // Open-front robes (Nhật Bình / Haori): subtle collar-corner shoulder stay so coat doesn't slide off back
        att = makeShoulderBlendedAttachment(vIdx, wp, L, 0.42);
      } else if (cfg.waistBeltY !== undefined && Math.abs(bindPt.y - cfg.waistBeltY) < 0.024) {
        att = {
          vertexIndex: vIdx,
          frameA: 'pelvis',
          offsetA: worldToBoneLocal(wp, L.pelvis, L.pelvisQuat),
          strength: cfg.waistBeltStrength ?? 0.36,
        };
      }

      if (att) {
        backAtts.push(att);
        backInvMass.push(att.strength >= 0.99 ? 0 : 1.0);
      } else {
        backInvMass.push(1.0);
      }
    }
  }

  const backId = `${cfg.idPrefix}_bodice_back`;
  panels.push({
    id: backId,
    colorSlot: cfg.colorSlot,
    positions: backPos,
    uvs: backUvs,
    indices: backTopo.indices,
    invMasses: backInvMass,
    stretchEdges: backTopo.stretchEdges,
    shearEdges: backTopo.shearEdges,
    bendEdges: [],
    attachments: backAtts,
    boneTransport: backBT,
    weave: cfg.weave,
    pattern: cfg.bodyPattern,
    stiffnessScale: cfg.stiffnessScale ?? 1.0,
    windScale: cfg.windScale ?? 0.95,
    tailorShrink: cfg.tailorShrink ?? 0.97,
    layer,
    skinOffset,
    ignoreColliderTags: cfg.ignoreColliderTags,
  });

  // Track armhole & neckline vertex references for 1-to-1 stitching!
  const leftArmholeVerts: Array<{ panelId: string; vIdx: number; pos: THREE.Vector3 }> = [];
  const rightArmholeVerts: Array<{ panelId: string; vIdx: number; pos: THREE.Vector3 }> = [];
  const necklineVerts: Array<{ panelId: string; vIdx: number; pos: THREE.Vector3; isFront: boolean }> = [];

  const getBackV = (r: number, colSigned: number) => r * backTopo.stride + (colsHalf - colSigned);
  const getPosOf = (arr: number[], vIdx: number) =>
    new THREE.Vector3(arr[vIdx * 3], arr[vIdx * 3 + 1], arr[vIdx * 3 + 2]);

  if (cfg.splitFront === 'closed') {
    // Single continuous Front panel (col 0 = right -X .. 2*colsHalf = left +X)
    const frontCols = colsHalf * 2;
    const frontTopo = createGridTopology(totalRows, frontCols, false);
    const frontPos: number[] = [];
    const frontUvs: number[] = [];
    const frontInvMass: number[] = [];
    const frontAtts: VertexAttachment[] = [];
    const frontVertCount = (totalRows + 1) * frontTopo.stride;
    const frontBT: BoneTransportSpec = {
      frameA: new Uint8Array(frontVertCount),
      frameB: new Uint8Array(frontVertCount),
      blendB: new Float32Array(frontVertCount),
      follow: new Float32Array(frontVertCount),
    };

    for (let r = 0; r <= totalRows; r++) {
      const v = r / totalRows;
      for (let c = 0; c <= frontCols; c++) {
        const colSigned = c - colsHalf; // -colsHalf .. +colsHalf
        const bindPt = evalBodicePoint(true, r, colSigned);
        const wp = bindTorsoToWorld(L, bindPt.x, bindPt.y, bindPt.z);
        const vIdx = r * frontTopo.stride + c;
        frontPos.push(wp.x, wp.y, wp.z);
        frontUvs.push(c / frontCols, v);
        assignBodiceTransport(frontBT, vIdx, r, colSigned, bindPt.y);

        let att: VertexAttachment | null = null;
        if (cfg.waistBeltY !== undefined && Math.abs(bindPt.y - cfg.waistBeltY) < 0.024) {
          att = {
            vertexIndex: vIdx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(wp, L.pelvis, L.pelvisQuat),
            strength: cfg.waistBeltStrength ?? 0.36,
          };
        }
        if (att) {
          frontAtts.push(att);
          frontInvMass.push(att.strength >= 0.99 ? 0 : 1.0);
        } else {
          frontInvMass.push(1.0);
        }
      }
    }

    const frontId = `${cfg.idPrefix}_bodice_front`;
    panels.push({
      id: frontId,
      colorSlot: cfg.colorSlot,
      positions: frontPos,
      uvs: frontUvs,
      indices: frontTopo.indices,
      invMasses: frontInvMass,
      stretchEdges: frontTopo.stretchEdges,
      shearEdges: frontTopo.shearEdges,
      bendEdges: [],
      attachments: frontAtts,
      boneTransport: frontBT,
      weave: cfg.weave,
      pattern: cfg.bodyPattern,
      stiffnessScale: cfg.stiffnessScale ?? 1.0,
      windScale: cfg.windScale ?? 0.95,
      tailorShrink: cfg.tailorShrink ?? 0.97,
      layer,
      skinOffset,
      ignoreColliderTags: cfg.ignoreColliderTags,
    });

    const getFrontV = (r: number, colSigned: number) => r * frontTopo.stride + (colSigned + colsHalf);

    // 1. Left & Right Shoulder Seams (r = 0, |colSigned| >= neckCols) -> 1-to-1 welded stitches!
    for (let cs = neckCols; cs <= colsHalf; cs++) {
      stitches.push({ panelA: frontId, vertexA: getFrontV(0, cs), panelB: backId, vertexB: getBackV(0, cs), restLen: 0.001, compliance: 1e-7 });
      stitches.push({ panelA: frontId, vertexA: getFrontV(0, -cs), panelB: backId, vertexB: getBackV(0, -cs), restLen: 0.001, compliance: 1e-7 });
    }

    // 2. Left & Right Side Seams (from armpit r=armholeRows down to sideSlitY or hem!)
    for (let r = armholeRows; r <= totalRows; r++) {
      const bindY = evalBodicePoint(true, r, colsHalf).y;
      if (cfg.sideSlitY !== undefined && bindY < cfg.sideSlitY) continue;
      stitches.push({ panelA: frontId, vertexA: getFrontV(r, colsHalf), panelB: backId, vertexB: getBackV(r, colsHalf), restLen: 0.001, compliance: 1e-7 });
      stitches.push({ panelA: frontId, vertexA: getFrontV(r, -colsHalf), panelB: backId, vertexB: getBackV(r, -colsHalf), restLen: 0.001, compliance: 1e-7 });
    }

    // 3. Collect closed Left & Right Armhole Loops (order: top shoulder -> front down -> armpit -> back up)
    for (let r = 0; r <= armholeRows; r++) {
      const vf = getFrontV(r, colsHalf);
      leftArmholeVerts.push({ panelId: frontId, vIdx: vf, pos: getPosOf(frontPos, vf) });
      const vfr = getFrontV(r, -colsHalf);
      rightArmholeVerts.push({ panelId: frontId, vIdx: vfr, pos: getPosOf(frontPos, vfr) });
    }
    for (let r = armholeRows - 1; r >= 1; r--) {
      const vb = getBackV(r, colsHalf);
      leftArmholeVerts.push({ panelId: backId, vIdx: vb, pos: getPosOf(backPos, vb) });
      const vbr = getBackV(r, -colsHalf);
      rightArmholeVerts.push({ panelId: backId, vIdx: vbr, pos: getPosOf(backPos, vbr) });
    }

    // 4. Collect Neckline Loop (front right -> front center -> front left -> back left -> back center -> back right)
    for (let cs = -neckCols; cs <= neckCols; cs++) {
      const vf = getFrontV(0, cs);
      necklineVerts.push({ panelId: frontId, vIdx: vf, pos: getPosOf(frontPos, vf), isFront: true });
    }
    for (let cs = neckCols - 1; cs >= -(neckCols - 1); cs--) {
      const vb = getBackV(0, cs);
      necklineVerts.push({ panelId: backId, vIdx: vb, pos: getPosOf(backPos, vb), isFront: false });
    }
  } else {
    // Split Front: front_left (colSigned 0..+colsHalf) & front_right (colSigned -colsHalf..0)
    const halfTopo = createGridTopology(totalRows, colsHalf, false);

    const buildHalf = (side: 'left' | 'right') => {
      const isLeft = side === 'left';
      const pos: number[] = [];
      const uvs: number[] = [];
      const invMass: number[] = [];
      const atts: VertexAttachment[] = [];
      const halfVertCount = (totalRows + 1) * halfTopo.stride;
      const halfBT: BoneTransportSpec = {
        frameA: new Uint8Array(halfVertCount),
        frameB: new Uint8Array(halfVertCount),
        blendB: new Float32Array(halfVertCount),
        follow: new Float32Array(halfVertCount),
      };

      for (let r = 0; r <= totalRows; r++) {
        const v = r / totalRows;
        for (let c = 0; c <= colsHalf; c++) {
          const colSigned = isLeft ? c : c - colsHalf;
          const bindPt = evalBodicePoint(true, r, colSigned, side);
          const wp = bindTorsoToWorld(L, bindPt.x, bindPt.y, bindPt.z);
          const vIdx = r * halfTopo.stride + c;
          pos.push(wp.x, wp.y, wp.z);
          const u = isLeft
            ? THREE.MathUtils.lerp(0.0, 0.25, c / colsHalf)
            : THREE.MathUtils.lerp(0.75, 1.0, c / colsHalf);
          uvs.push(u, v);
          assignBodiceTransport(halfBT, vIdx, r, colSigned, bindPt.y);

          let att: VertexAttachment | null = null;
          if (cfg.waistBeltY !== undefined && Math.abs(bindPt.y - cfg.waistBeltY) < 0.024) {
            att = {
              vertexIndex: vIdx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(wp, L.pelvis, L.pelvisQuat),
              strength: cfg.waistBeltStrength ?? 0.36,
            };
          } else if (cfg.splitFront === 'open' && r === 0 && Math.abs(colSigned) <= neckCols + 1) {
            att = makeShoulderBlendedAttachment(vIdx, wp, L, 0.42);
          }

          if (att) {
            atts.push(att);
            invMass.push(att.strength >= 0.99 ? 0 : 1.0);
          } else {
            invMass.push(1.0);
          }
        }
      }

      const id = `${cfg.idPrefix}_bodice_front_${side}`;
      panels.push({
        id,
        colorSlot: cfg.colorSlot,
        positions: pos,
        uvs,
        indices: halfTopo.indices,
        invMasses: invMass,
        stretchEdges: halfTopo.stretchEdges,
        shearEdges: halfTopo.shearEdges,
        bendEdges: [],
        attachments: atts,
        boneTransport: halfBT,
        weave: cfg.weave,
        pattern: cfg.bodyPattern,
        stiffnessScale: cfg.stiffnessScale ?? 1.0,
        windScale: cfg.windScale ?? 0.95,
        tailorShrink: cfg.tailorShrink ?? 0.97,
        layer,
        skinOffset: cfg.splitFront === 'wrap' && isLeft ? skinOffset + 0.002 : skinOffset,
        ignoreColliderTags: cfg.ignoreColliderTags,
      });
      return { id, pos };
    };

    const frontL = buildHalf('left');
    const frontR = buildHalf('right');
    const getFL = (r: number, colSigned: number) => r * halfTopo.stride + colSigned; // colSigned 0..colsHalf
    const getFR = (r: number, colSigned: number) => r * halfTopo.stride + (colSigned + colsHalf); // colSigned -colsHalf..0

    // 1. Shoulder Seams (r = 0, |colSigned| >= neckCols)
    for (let cs = neckCols; cs <= colsHalf; cs++) {
      stitches.push({ panelA: frontL.id, vertexA: getFL(0, cs), panelB: backId, vertexB: getBackV(0, cs), restLen: 0.001, compliance: 1e-7 });
      stitches.push({ panelA: frontR.id, vertexA: getFR(0, -cs), panelB: backId, vertexB: getBackV(0, -cs), restLen: 0.001, compliance: 1e-7 });
    }

    // 2. Side Seams (below armpit down to slit/hem)
    for (let r = armholeRows; r <= totalRows; r++) {
      const bindY = evalBodicePoint(true, r, colsHalf, 'left').y;
      if (cfg.sideSlitY !== undefined && bindY < cfg.sideSlitY) continue;
      stitches.push({ panelA: frontL.id, vertexA: getFL(r, colsHalf), panelB: backId, vertexB: getBackV(r, colsHalf), restLen: 0.001, compliance: 1e-7 });
      stitches.push({ panelA: frontR.id, vertexA: getFR(r, -colsHalf), panelB: backId, vertexB: getBackV(r, -colsHalf), restLen: 0.001, compliance: 1e-7 });
    }

    // 3. Center-Front Button Placket or Wrap Seam!
    if (cfg.splitFront === 'buttons') {
      const unbuttoned = cfg.unbuttoned ?? [false, false, false, false, false, false, false];
      for (let r = 0; r <= totalRows; r++) {
        const btnIdx = Math.min(6, Math.floor((r / Math.max(1, totalRows)) * 7));
        if (!unbuttoned[btnIdx]) {
          stitches.push({
            panelA: frontL.id,
            vertexA: getFL(r, 0),
            panelB: frontR.id,
            vertexB: getFR(r, 0),
            restLen: 0.0005,
            compliance: 1e-7,
          });
        }
      }
    } else if (cfg.splitFront === 'wrap') {
      // Cross-wrapped kimono/hanfu/hanbok: stitch overlapping front edges cleanly below the Y-collar cross point!
      const crossRow = Math.round(armholeRows * 0.95);
      for (let r = crossRow; r <= totalRows; r++) {
        const targetColR = -Math.min(colsHalf - 2, Math.max(1, Math.round(colsHalf * (cfg.wrapOverlap ?? 0.25))));
        stitches.push({
          panelA: frontL.id,
          vertexA: getFL(r, 0),
          panelB: frontR.id,
          vertexB: getFR(r, targetColR),
          restLen: 0.006,
          compliance: 3e-6,
        });
      }
    }

    // 4. Armhole loops
    for (let r = 0; r <= armholeRows; r++) {
      const vfl = getFL(r, colsHalf);
      leftArmholeVerts.push({ panelId: frontL.id, vIdx: vfl, pos: getPosOf(frontL.pos, vfl) });
      const vfr = getFR(r, -colsHalf);
      rightArmholeVerts.push({ panelId: frontR.id, vIdx: vfr, pos: getPosOf(frontR.pos, vfr) });
    }
    for (let r = armholeRows - 1; r >= 1; r--) {
      const vb = getBackV(r, colsHalf);
      leftArmholeVerts.push({ panelId: backId, vIdx: vb, pos: getPosOf(backPos, vb) });
      const vbr = getBackV(r, -colsHalf);
      rightArmholeVerts.push({ panelId: backId, vIdx: vbr, pos: getPosOf(backPos, vbr) });
    }

    // 5. Neckline Loop (right-front -> back -> left-front, open at front center if unbuttoned/open!)
    for (let cs = 0; cs >= -neckCols; cs--) {
      const vfr = getFR(0, cs);
      necklineVerts.push({ panelId: frontR.id, vIdx: vfr, pos: getPosOf(frontR.pos, vfr), isFront: true });
    }
    for (let cs = -(neckCols - 1); cs <= neckCols - 1; cs++) {
      const vb = getBackV(0, cs);
      necklineVerts.push({ panelId: backId, vIdx: vb, pos: getPosOf(backPos, vb), isFront: false });
    }
    for (let cs = neckCols; cs >= 0; cs--) {
      const vfl = getFL(0, cs);
      necklineVerts.push({ panelId: frontL.id, vIdx: vfl, pos: getPosOf(frontL.pos, vfl), isFront: true });
    }
  }

  // ---- Build Tailored Collar Sewn 1-to-1 to Bodice Neckline ----
  if (cfg.collar && necklineVerts.length >= 6) {
    const colCfg = cfg.collar;
    const isClosedLoop = cfg.splitFront === 'closed';
    const nCols = isClosedLoop ? necklineVerts.length : necklineVerts.length - 1;
    const isFolded = colCfg.type === 'folded_shirt' || colCfg.type === 'trench_lapel';
    const cRows = isFolded ? 4 : 3;
    const colTopo = createGridTopology(cRows, nCols, isClosedLoop);
    const cPos: number[] = [];
    const cUvs: number[] = [];
    const cInvMass: number[] = [];
    const cAtts: VertexAttachment[] = [];
    const colH = colCfg.height ?? (colCfg.type === 'mandarin' ? 0.034 : colCfg.type === 'stand_puffer' ? 0.046 : 0.028);
    const colId = `${cfg.idPrefix}_collar`;
    const colVertCount = (cRows + 1) * colTopo.stride;
    const colBT: BoneTransportSpec = {
      frameA: new Uint8Array(colVertCount).fill(BONE_FRAME_INDEX.neck),
      frameB: new Uint8Array(colVertCount).fill(BONE_FRAME_INDEX.torso),
      blendB: new Float32Array(colVertCount),
      follow: new Float32Array(colVertCount).fill(0.55),
    };

    for (let r = 0; r <= cRows; r++) {
      const v = r / cRows;
      for (let c = 0; c < colTopo.stride; c++) {
        const anchor = necklineVerts[c % necklineVerts.length];
        const base = anchor.pos;
        const neckCenter = new THREE.Vector3(L.neckBase.x, base.y, L.neckBase.z);
        const radial = base.clone().sub(neckCenter);
        radial.y = 0;
        if (radial.lengthSq() < 1e-5) radial.set(0, 0, 1);
        else radial.normalize();
        const upAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(L.torsoQuat);

        let pt = base.clone();
        if (isFolded) {
          // Rows 0..2 stand snugly around the neck; rows 2..4 fold closely DOWN onto clavicles & shoulders!
          const standH = anchor.isFront ? colH * 0.88 : colH;
          if (r <= 2) {
            const upT = r / 2;
            pt.addScaledVector(upAxis, upT * standH).addScaledVector(radial, upT * 0.002);
          } else {
            const foldT = (r - 2) / (cRows - 2);
            const dropAmt = colCfg.type === 'trench_lapel' ? 0.050 : standH + 0.011;
            const outAmt = colCfg.type === 'trench_lapel' ? 0.020 : 0.014;
            pt.addScaledVector(upAxis, standH - foldT * dropAmt).addScaledVector(radial, 0.005 + foldT * outAmt);
          }
        } else if (colCfg.type === 'kimono_eri' || colCfg.type === 'hanbok_dongjeong') {
          const stand = colCfg.type === 'hanbok_dongjeong' ? 0.018 : 0.022;
          pt.addScaledVector(upAxis, v * stand).addScaledVector(radial, v * 0.004);
        } else {
          pt.addScaledVector(upAxis, v * colH).addScaledVector(radial, -v * 0.004);
        }

        const vIdx = r * colTopo.stride + c;
        cPos.push(pt.x, pt.y, pt.z);
        cUvs.push(c / Math.max(1, nCols), v);

        if (r === 0) {
          stitches.push({
            panelA: colId,
            vertexA: vIdx,
            panelB: anchor.panelId,
            vertexB: anchor.vIdx,
            restLen: 0.0008,
            compliance: 1e-7,
          });
          if (!anchor.isFront && Math.abs(base.x - L.neckBase.x) < 0.03) {
            cAtts.push({
              vertexIndex: vIdx,
              frameA: 'neck',
              offsetA: worldToBoneLocal(pt, L.neckBase, L.torsoQuat),
              strength: 0.72,
            });
          }
        }
        cInvMass.push(1.0);
      }
    }

    panels.push({
      id: colId,
      colorSlot: colCfg.colorSlot,
      positions: cPos,
      uvs: cUvs,
      indices: colTopo.indices,
      invMasses: cInvMass,
      stretchEdges: colTopo.stretchEdges,
      shearEdges: colTopo.shearEdges,
      bendEdges: [],
      attachments: cAtts,
      boneTransport: colBT,
      weave: colCfg.weave ?? cfg.weave,
      stiffnessScale: isFolded ? 1.75 : 2.0,
      windScale: 0.12,
      preservePleatAngles: isFolded ? 0.78 : 0.65,
      layer: layer + 1,
      skinOffset: skinOffset + 0.002,
      ignoreColliderTags: cfg.ignoreColliderTags,
    });
  }

  // ---- Build Left & Right Sleeves Sewn 1-to-1 Directly Into the Closed Armhole Loops! ----
  if (cfg.sleeves) {
    for (const side of ['left', 'right'] as const) {
      const armholeLoop = side === 'left' ? leftArmholeVerts : rightArmholeVerts;
      const sleeveResult = buildArmholeSewnSleeve(L, {
        id: `${cfg.idPrefix}_sleeve_${side === 'left' ? 'l' : 'r'}`,
        side,
        armholeLoop,
        colorSlot: cfg.sleeveColorSlot ?? cfg.colorSlot,
        weave: cfg.weave,
        pattern: cfg.sleevePattern,
        style: cfg.sleeves.style,
        lengthRatio: cfg.sleeves.lengthRatio,
        fullness: cfg.sleeves.fullness,
        hangingDrop: cfg.sleeves.hangingDrop,
        stiffnessScale: cfg.sleeves.stiffnessScale ?? cfg.stiffnessScale ?? 1.0,
        windScale: cfg.sleeves.windScale ?? 1.05,
        layer,
        skinOffset,
      });
      panels.push(sleeveResult.panel);
      stitches.push(...sleeveResult.stitches);
    }
  }

  return { panels, stitches };
}

interface ArmholeSleeveOpts {
  id: string;
  side: 'left' | 'right';
  armholeLoop: Array<{ panelId: string; vIdx: number; pos: THREE.Vector3 }>;
  colorSlot: ClothPanelSpec['colorSlot'];
  weave: FabricWeaveType;
  pattern?: PatternKey;
  style: SleeveStyle;
  lengthRatio: number;
  fullness: number;
  hangingDrop?: number;
  stiffnessScale: number;
  windScale: number;
  layer: number;
  skinOffset: number;
}

/**
 * Builds a sleeve whose top ring (row 0) matches the bodice's closed armhole loop
 * 1-to-1 vertex-for-vertex, then transitions smoothly along the posed upper arm -> elbow -> wrist
 * using exact anatomical arm radii (sampleArmRadius + tailored ease) — ZERO floating arm tubes,
 * ZERO air-glued top seams, and authentic elbow crease compression folds!
 */
function buildArmholeSewnSleeve(
  L: RigLandmarks,
  opts: ArmholeSleeveOpts,
): { panel: ClothPanelSpec; stitches: SeamStitchSpec[] } {
  const isLeft = opts.side === 'left';
  const sideSign = isLeft ? 1 : -1;
  const shoulder = isLeft ? L.leftShoulder : L.rightShoulder;
  const elbow = isLeft ? L.leftElbow : L.rightElbow;
  const wrist = isLeft ? L.leftWrist : L.rightWrist;
  const upperLen = shoulder.distanceTo(elbow);
  const forearmLen = elbow.distanceTo(wrist);
  const totalArmLen = upperLen + forearmLen;
  const effectiveLen = totalArmLen * opts.lengthRatio;

  const cols = opts.armholeLoop.length; // Exact 1-to-1 match with bodice armhole!
  const rows = opts.lengthRatio < 0.55 ? 12 : 22;

  const { indices, stretchEdges, shearEdges, stride } = createGridTopology(rows, cols, true);
  const positions: number[] = [];
  const uvs: number[] = [];
  const invMasses: number[] = [];
  const attachments: VertexAttachment[] = [];
  const stitches: SeamStitchSpec[] = [];

  const vertCount = (rows + 1) * stride;
  const sleeveBT: BoneTransportSpec = {
    frameA: new Uint8Array(vertCount),
    frameB: new Uint8Array(vertCount),
    blendB: new Float32Array(vertCount),
    follow: new Float32Array(vertCount),
  };
  const shIdx = isLeft ? BONE_FRAME_INDEX.leftShoulder : BONE_FRAME_INDEX.rightShoulder;
  const upperIdx = isLeft ? BONE_FRAME_INDEX.leftUpperArm : BONE_FRAME_INDEX.rightUpperArm;
  const foreIdx = isLeft ? BONE_FRAME_INDEX.leftForearm : BONE_FRAME_INDEX.rightForearm;

  // Compute reference armhole center & per-column unit radial directions around upper arm
  const upperDir = elbow.clone().sub(shoulder).normalize();
  const armholeCenter = new THREE.Vector3();
  for (const a of opts.armholeLoop) armholeCenter.add(a.pos);
  armholeCenter.divideScalar(cols);

  // Build stable local arm frame + non-overlapping orthogonal hanging pouch axis for any 3D arm orientation!
  const buildSegFrame = (dir: THREE.Vector3) => {
    let front = new THREE.Vector3(0, 0, 1).addScaledVector(dir, -dir.z);
    if (front.lengthSq() < 0.04) front.set(1, 0, 0).addScaledVector(dir, -dir.x);
    front.normalize();
    let down = new THREE.Vector3().crossVectors(front, dir).normalize();
    if (down.y > 0) down.negate();
    front.crossVectors(dir, down).normalize();
    if (front.z < -0.5) front.negate();

    // Orthogonal hanging pouch direction:
    // - When arm is lifted out/horizontal: pure gravity (-Y) projected orthogonal to arm axis
    // - When arm hangs straight down by torso: smoothly rotates backward/slightly outward clear of ribcage!
    // Always strictly perpendicular to arm axis -> ZERO ring overlap / ZERO inverted triangles!
    const gravPerp = new THREE.Vector3(0, -1, 0).addScaledVector(dir, dir.y);
    const gravLen = gravPerp.length();
    if (gravLen > 1e-4) gravPerp.divideScalar(gravLen);
    else gravPerp.set(sideSign * 0.2, 0, -0.98).normalize();

    const backFlank = new THREE.Vector3(sideSign * 0.22, -0.18, -0.95);
    backFlank.addScaledVector(dir, -backFlank.dot(dir));
    if (backFlank.lengthSq() > 1e-5) backFlank.normalize();
    else backFlank.copy(down);

    const armUpness = THREE.MathUtils.smoothstep(dir.y, -0.82, -0.28);
    const pouchDir = backFlank.clone().lerp(gravPerp, armUpness);
    pouchDir.addScaledVector(dir, -pouchDir.dot(dir));
    if (pouchDir.lengthSq() > 1e-5) pouchDir.normalize();
    else pouchDir.copy(down);

    const pouchDotFront = pouchDir.dot(front);
    const pouchDotDown = pouchDir.dot(down);

    return { front, down, pouchDir, pouchDotFront, pouchDotDown };
  };

  const upperFrame = buildSegFrame(upperDir);
  const foreDir = wrist.clone().sub(elbow).normalize();
  const foreFrame = buildSegFrame(foreDir);

  // Determine exact angular parameter phi_c around arm axis for each armhole vertex
  // so sleeve rows 1..rows align WITHOUT ANY TWIST against row 0!
  const colPhis: number[] = [];
  for (let c = 0; c < cols; c++) {
    const rel = opts.armholeLoop[c].pos.clone().sub(armholeCenter);
    const fComp = rel.dot(upperFrame.front);
    const dComp = rel.dot(upperFrame.down);
    colPhis.push(Math.atan2(dComp, fComp));
  }

  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 = armhole seam, 1 = cuff
    const dist = v * effectiveLen;
    const isUpper = dist <= upperLen;
    const segT = isUpper
      ? dist / Math.max(0.01, upperLen)
      : (dist - upperLen) / Math.max(0.01, forearmLen);

    const center = isUpper
      ? shoulder.clone().lerp(elbow, segT)
      : elbow.clone().lerp(wrist, Math.min(1, segT));

    const frame = isUpper ? upperFrame : foreFrame;
    const armSkinR = sampleArmRadius(L.cut, dist, upperLen, forearmLen);
    const elbowBlend = THREE.MathUtils.smoothstep(dist, upperLen - 0.06, upperLen + 0.06);

    for (let c = 0; c < stride; c++) {
      const u = c / cols;
      const phi = colPhis[c];
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      // Convex directional mask [0..1] along orthogonal hanging pouch axis (guarantees zero self-intersection!)
      const pouchMask = Math.max(0, cosP * frame.pouchDotFront + sinP * frame.pouchDotDown);

      let pt: THREE.Vector3;
      if (r === 0) {
        pt = opts.armholeLoop[c].pos.clone();
      } else {
        let rad = armSkinR + 0.011;
        let pouchExt = 0;

        if (opts.style === 'fitted') {
          const ease = THREE.MathUtils.lerp(0.016, 0.011, v) * opts.fullness;
          rad = armSkinR + Math.max(0.009, ease);
          if (opts.lengthRatio > 0.75 && v > 0.88) {
            rad = Math.max(armSkinR + 0.008, rad * 0.91);
          }
        } else if (opts.style === 'wide_straight') {
          const flare = Math.pow(v, 0.75);
          rad = armSkinR + THREE.MathUtils.lerp(0.018, 0.088 * opts.fullness, flare);
          if (pouchMask > 0) {
            pouchExt = (opts.hangingDrop ?? 0.12) * pouchMask * Math.pow(v, 0.82) * opts.fullness;
          }
        } else if (opts.style === 'hanging_rectangular') {
          rad = armSkinR + THREE.MathUtils.lerp(0.016, 0.032 * opts.fullness, v);
          if (pouchMask > 0) {
            const rectEnv = Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.5) * (1 - 0.06 * Math.pow(v, 3));
            pouchExt = (opts.hangingDrop ?? 0.24) * Math.pow(pouchMask, 0.88) * rectEnv * opts.fullness;
          }
        } else if (opts.style === 'bell_curved') {
          const belly = Math.sin(v * Math.PI * 0.88);
          rad = armSkinR + THREE.MathUtils.lerp(0.016, 0.062 * opts.fullness, Math.pow(v, 0.85));
          if (pouchMask > 0) {
            pouchExt = (opts.hangingDrop ?? 0.16) * pouchMask * (0.2 + 0.92 * belly) * opts.fullness;
          }
        } else if (opts.style === 'puff_gigot') {
          const puff = Math.exp(-Math.pow((v - 0.22) / 0.20, 2)) * 0.072 * opts.fullness;
          rad = armSkinR + THREE.MathUtils.lerp(0.014, 0.010, v) + puff;
        } else if (opts.style === 'puffer') {
          const baffle = Math.pow(Math.abs(Math.sin(v * Math.PI * 6)), 0.75) * 0.016;
          rad = armSkinR + THREE.MathUtils.lerp(0.022, 0.016, v) * opts.fullness + baffle;
        }

        const tubePt = center
          .clone()
          .addScaledVector(frame.front, cosP * rad)
          .addScaledVector(frame.down, sinP * rad)
          .addScaledVector(frame.pouchDir, pouchExt);

        if (r === 1) {
          const anchor = opts.armholeLoop[c].pos;
          pt = anchor.clone().lerp(tubePt, 0.58);
        } else if (r === 2) {
          const anchor = opts.armholeLoop[c].pos;
          pt = anchor.clone().lerp(tubePt, 0.86);
        } else {
          pt = tubePt;
        }
      }

      const vIdx = r * stride + c;
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);

      // Assign incremental pose-delta bone transport (0 force when still; carries sleeves cleanly on 150° swings!)
      if (r === 0) {
        sleeveBT.frameA[vIdx] = shIdx;
        sleeveBT.frameB[vIdx] = upperIdx;
        sleeveBT.blendB[vIdx] = 0.55;
        sleeveBT.follow[vIdx] = 0.80;
      } else {
        sleeveBT.frameA[vIdx] = upperIdx;
        sleeveBT.frameB[vIdx] = foreIdx;
        sleeveBT.blendB[vIdx] = elbowBlend;
        sleeveBT.follow[vIdx] = r === 1 ? 0.90 : 0.985;
      }

      if (r === 0) {
        const target = opts.armholeLoop[c];
        stitches.push({
          panelA: opts.id,
          vertexA: vIdx,
          panelB: target.panelId,
          vertexB: target.vIdx,
          restLen: 0.0008,
          compliance: 1e-7,
        });
      }

      invMasses.push(1.0);
    }
  }

  // Ensure outward triangle winding on the closed sleeve cylinder
  const rCheck = Math.min(3, rows - 1);
  const a0 = rCheck * stride;
  const b0 = rCheck * stride + 1;
  const d0 = (rCheck + 1) * stride;
  const vA = new THREE.Vector3(positions[a0 * 3], positions[a0 * 3 + 1], positions[a0 * 3 + 2]);
  const vB = new THREE.Vector3(positions[b0 * 3], positions[b0 * 3 + 1], positions[b0 * 3 + 2]);
  const vD = new THREE.Vector3(positions[d0 * 3], positions[d0 * 3 + 1], positions[d0 * 3 + 2]);
  const triN = new THREE.Vector3().crossVectors(vD.clone().sub(vA), vB.clone().sub(vA));
  const outVec = vA.clone().sub(shoulder.clone().lerp(elbow, (rCheck / rows) * opts.lengthRatio));
  if (triN.dot(outVec) < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
    }
  }

  return {
    panel: {
      id: opts.id,
      colorSlot: opts.colorSlot,
      positions,
      uvs,
      indices,
      invMasses,
      stretchEdges,
      shearEdges,
      bendEdges: [],
      attachments,
      boneTransport: sleeveBT,
      weave: opts.weave,
      pattern: opts.pattern,
      stiffnessScale: opts.stiffnessScale,
      windScale: opts.windScale,
      tailorShrink: opts.style === 'fitted' ? 0.975 : 1.0,
      layer: opts.layer,
      skinOffset: Math.max(opts.skinOffset, 0.0088),
      friction: 0.44,
    },
    stitches,
  };
}

// ============================================================================
// CORE BUILDER B: Continuous 4-Panel Bifurcated Tailored Trousers
//                 (Zero Floating Pipes, Zero Crotch Hole, Real Hip & Knee Folds!)
// ============================================================================

function buildTailoredTrousers(
  L: RigLandmarks,
  colorSlot: ClothPanelSpec['colorSlot'],
  fit: 'slim' | 'regular' | 'loose',
  yTop: number,
  yBottom: number,
  weave: FabricWeaveType = 'wool',
  layer = 1,
): BuiltGarment {
  const cut = L.cut;
  const yCrotch = 0.742;
  const pelvisRows = 9;
  const legRows = 20;
  const totalRows = pelvisRows + legRows;
  const colsHalf = 8; // 16 circumferential columns per leg, 32 around waist/hips!

  const waistEase = fit === 'slim' ? 0.007 : fit === 'loose' ? 0.011 : 0.009;
  const hipEase = fit === 'slim' ? 0.010 : fit === 'loose' ? 0.022 : 0.015;
  const thighEase = fit === 'slim' ? 0.012 : fit === 'loose' ? 0.036 : 0.021;
  const ankleEase = fit === 'slim' ? 0.015 : fit === 'loose' ? 0.056 : 0.028;

  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const topo = createGridTopology(totalRows, colsHalf, false);

  const evalTrouserPoint = (
    isFront: boolean,
    side: 'left' | 'right',
    r: number,
    cNorm: number,
  ): { wp: THREE.Vector3; bindY: number } => {
    const isLeft = side === 'left';
    const sideSign = isLeft ? 1 : -1;
    const hipBindX = sideSign * 0.092;

    if (r <= pelvisRows) {
      const uP = r / pelvisRows;
      const y = THREE.MathUtils.lerp(yTop, yCrotch, uP);

      const thetaTrunk = isFront
        ? sideSign * cNorm * (Math.PI * 0.5)
        : Math.PI - sideSign * cNorm * (Math.PI * 0.5);
      const surf = sampleTrunkSurface(cut, Math.max(0.77, y), thetaTrunk);
      const easeP = THREE.MathUtils.lerp(waistEase, hipEase, Math.pow(uP, 0.8));
      const trunkX = surf.x + surf.nx * easeP;
      const trunkZ = surf.z + surf.nz * easeP;

      const legR = sampleLegRadius(cut, y) + thighEase;
      const legAngle = isFront
        ? sideSign * (cNorm * Math.PI - Math.PI * 0.5)
        : Math.PI - sideSign * (cNorm * Math.PI - Math.PI * 0.5);
      const legX = hipBindX + Math.sin(legAngle) * legR;
      const legZ = Math.cos(legAngle) * legR;

      const bifurT = THREE.MathUtils.smoothstep(uP, 0.42, 1.0);
      let bx = THREE.MathUtils.lerp(trunkX, legX, bifurT);
      let bz = THREE.MathUtils.lerp(trunkZ, legZ, bifurT);

      if (cNorm < 0.001) {
        bx = 0;
        if (r === pelvisRows) {
          bz = isFront ? 0.012 : -0.012;
        }
      }

      return { wp: bindLegToWorld(L, side, bx, y, bz), bindY: y };
    }

    const uL = (r - pelvisRows) / legRows;
    const y = THREE.MathUtils.lerp(yCrotch, yBottom, uL);
    const legSkinR = sampleLegRadius(cut, y);
    const ease = THREE.MathUtils.lerp(thighEase, ankleEase, Math.pow(uL, 0.85));
    const rad = legSkinR + ease;

    const wave = fit === 'loose' ? Math.sin(cNorm * Math.PI * 3 + uL * 2) * 0.004 * uL : 0;
    const legAngle = isFront
      ? sideSign * (cNorm * Math.PI - Math.PI * 0.5)
      : Math.PI - sideSign * (cNorm * Math.PI - Math.PI * 0.5);

    const bx = hipBindX + Math.sin(legAngle) * (rad + wave);
    const bz = Math.cos(legAngle) * (rad + wave);
    return { wp: bindLegToWorld(L, side, bx, y, bz), bindY: y };
  };

  const makeQuarter = (isFront: boolean, side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const pos: number[] = [];
    const uvs: number[] = [];
    const invMass: number[] = [];
    const atts: VertexAttachment[] = [];
    const vertCount = (totalRows + 1) * topo.stride;
    const legBT: BoneTransportSpec = {
      frameA: new Uint8Array(vertCount),
      frameB: new Uint8Array(vertCount),
      blendB: new Float32Array(vertCount),
      follow: new Float32Array(vertCount),
    };
    const pelvisIdx = BONE_FRAME_INDEX.pelvis;
    const thighIdx = isLeft ? BONE_FRAME_INDEX.leftThigh : BONE_FRAME_INDEX.rightThigh;
    const shinIdx = isLeft ? BONE_FRAME_INDEX.leftShin : BONE_FRAME_INDEX.rightShin;
    const legFollowBase = fit === 'loose' ? 0.86 : 0.96;

    for (let r = 0; r <= totalRows; r++) {
      const v = r / totalRows;
      for (let c = 0; c <= colsHalf; c++) {
        const cNorm =
          (isFront && isLeft) || (!isFront && !isLeft)
            ? c / colsHalf
            : 1 - c / colsHalf;

        const { wp, bindY } = evalTrouserPoint(isFront, side, r, cNorm);
        const vIdx = r * topo.stride + c;
        pos.push(wp.x, wp.y, wp.z);
        uvs.push(c / colsHalf, v);

        if (r === 0) {
          atts.push({
            vertexIndex: vIdx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(wp, L.pelvis, L.pelvisQuat),
            strength: 1.0,
          });
          invMass.push(0);
          legBT.frameA[vIdx] = pelvisIdx;
          legBT.frameB[vIdx] = pelvisIdx;
          legBT.blendB[vIdx] = 0;
          legBT.follow[vIdx] = 0;
        } else {
          invMass.push(1.0);
          if (bindY >= 0.78) {
            const tThigh = 1 - THREE.MathUtils.smoothstep(bindY, 0.78, 0.89);
            legBT.frameA[vIdx] = pelvisIdx;
            legBT.frameB[vIdx] = thighIdx;
            legBT.blendB[vIdx] = tThigh;
            legBT.follow[vIdx] = 0.74;
          } else if (bindY >= 0.40) {
            const tShin = 1 - THREE.MathUtils.smoothstep(bindY, 0.40, 0.52);
            legBT.frameA[vIdx] = thighIdx;
            legBT.frameB[vIdx] = shinIdx;
            legBT.blendB[vIdx] = tShin;
            legBT.follow[vIdx] = legFollowBase;
          } else {
            legBT.frameA[vIdx] = shinIdx;
            legBT.frameB[vIdx] = shinIdx;
            legBT.blendB[vIdx] = 0;
            const hemRelax = fit === 'loose' ? THREE.MathUtils.smoothstep(0.24 - bindY, 0, 0.18) * 0.12 : 0;
            legBT.follow[vIdx] = legFollowBase - hemRelax;
          }
        }
      }
    }

    const id = `trouser_${isFront ? 'front' : 'back'}_${side}`;
    panels.push({
      id,
      colorSlot,
      positions: pos,
      uvs,
      indices: topo.indices,
      invMasses: invMass,
      stretchEdges: topo.stretchEdges,
      shearEdges: topo.shearEdges,
      bendEdges: [],
      attachments: atts,
      boneTransport: legBT,
      weave,
      stiffnessScale: fit === 'loose' ? 0.72 : 1.05,
      windScale: fit === 'loose' ? 1.15 : 0.75,
      tailorShrink: fit === 'slim' ? 0.965 : 0.985,
      layer,
      skinOffset: layer === 0 ? 0.0055 : 0.0088,
      friction: 0.42,
    });
    return id;
  };

  const fL = makeQuarter(true, 'left');
  const fR = makeQuarter(true, 'right');
  const bL = makeQuarter(false, 'left');
  const bR = makeQuarter(false, 'right');

  const vAt = (r: number, c: number) => r * topo.stride + c;

  // 1. Outer Left Side Seam (full length: waist -> ankle): fL(c=colsHalf) <-> bL(c=0)
  // 2. Outer Right Side Seam (full length: waist -> ankle): fR(c=0) <-> bR(c=colsHalf)
  for (let r = 0; r <= totalRows; r++) {
    stitches.push({ panelA: fL, vertexA: vAt(r, colsHalf), panelB: bL, vertexB: vAt(r, 0), restLen: 0.001, compliance: 1e-7 });
    stitches.push({ panelA: fR, vertexA: vAt(r, 0), panelB: bR, vertexB: vAt(r, colsHalf), restLen: 0.001, compliance: 1e-7 });
  }

  // 3. Center-Front Fly Seam (r=0..pelvisRows): fL(c=0) <-> fR(c=colsHalf)
  // 4. Center-Back Seat Seam (r=0..pelvisRows): bL(c=colsHalf) <-> bR(c=0)
  for (let r = 0; r <= pelvisRows; r++) {
    stitches.push({ panelA: fL, vertexA: vAt(r, 0), panelB: fR, vertexB: vAt(r, colsHalf), restLen: 0.001, compliance: 1e-7 });
    stitches.push({ panelA: bL, vertexA: vAt(r, colsHalf), panelB: bR, vertexB: vAt(r, 0), restLen: 0.001, compliance: 1e-7 });
  }

  // 5. Left & Right Leg Inseams (r=pelvisRows..totalRows): fL(c=0) <-> bL(c=colsHalf), fR(c=colsHalf) <-> bR(c=0)
  for (let r = pelvisRows; r <= totalRows; r++) {
    stitches.push({ panelA: fL, vertexA: vAt(r, 0), panelB: bL, vertexB: vAt(r, colsHalf), restLen: 0.001, compliance: 1e-7 });
    stitches.push({ panelA: fR, vertexA: vAt(r, colsHalf), panelB: bR, vertexB: vAt(r, 0), restLen: 0.001, compliance: 1e-7 });
  }

  return { panels, stitches, extraColliders: () => [] };
}

// ============================================================================
// CORE BUILDER C: Contoured Anatomical Skirt & Tube Builder (with Dihedral Pleats!)
// ============================================================================

interface ContouredTubeOptions {
  id: string;
  colorSlot: ClothPanelSpec['colorSlot'];
  rows: number;
  cols: number;
  closedU: boolean;
  angleStart?: number;
  angleEnd?: number;
  yTop: number;
  yBottom: number;
  /** Return [easeX, easeZ, yOffset, zBias] relative to exact body surface (or absolute radial flare below pelvis!) */
  easeProfile: (v: number, theta: number, y: number) => [number, number, number?, number?];
  attachRule?: (
    r: number,
    c: number,
    v: number,
    theta: number,
    worldPos: THREE.Vector3,
    vertexIndex: number,
  ) => VertexAttachment | null;
  weave?: FabricWeaveType;
  pattern?: PatternKey;
  stiffnessScale?: number;
  windScale?: number;
  preservePleatAngles?: number;
  tailorShrink?: number;
  layer?: number;
  skinOffset?: number;
  ignoreColliderTags?: string[];
}

function buildContouredTube(L: RigLandmarks, opts: ContouredTubeOptions): ClothPanelSpec {
  const { rows, cols, closedU } = opts;
  const { indices, stretchEdges, shearEdges, stride } = createGridTopology(rows, cols, closedU);

  const positions: number[] = [];
  const uvs: number[] = [];
  const invMasses: number[] = [];
  const attachments: VertexAttachment[] = [];
  const vertCount = (rows + 1) * stride;
  const tubeBT: BoneTransportSpec = {
    frameA: new Uint8Array(vertCount),
    frameB: new Uint8Array(vertCount),
    blendB: new Float32Array(vertCount),
    follow: new Float32Array(vertCount),
  };
  const anchorIdx = opts.yTop > 1.10 ? BONE_FRAME_INDEX.torso : BONE_FRAME_INDEX.pelvis;

  const aStart = opts.angleStart ?? -Math.PI;
  const aEnd = opts.angleEnd ?? Math.PI;
  const cut = L.cut;

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const baseY = THREE.MathUtils.lerp(opts.yTop, opts.yBottom, v);
    const yokeFollow = THREE.MathUtils.clamp(1 - v / 0.45, 0, 1) * 0.35;

    for (let c = 0; c < stride; c++) {
      const u = c / cols;
      const theta = closedU ? u * Math.PI * 2 : THREE.MathUtils.lerp(aStart, aEnd, u);
      const prof = opts.easeProfile(v, theta, baseY);
      const easeX = prof[0];
      const easeZ = prof[1];
      const yOff = prof[2] ?? 0;
      const zBias = prof[3] ?? 0;
      const y = baseY + yOff;

      // Conform upper part directly to EXACT trunk/waist/hip anatomy; flare smoothly below hips!
      const refY = Math.max(0.84, Math.min(1.405, y));
      const surf = sampleTrunkSurface(cut, refY, theta);
      const bx = surf.x + surf.nx * easeX;
      const bz = surf.z + surf.nz * easeZ + zBias;

      const wp = bindTorsoToWorld(L, bx, y, bz);
      const vIdx = r * stride + c;
      positions.push(wp.x, wp.y, wp.z);
      uvs.push(u, v);

      tubeBT.frameA[vIdx] = anchorIdx;
      tubeBT.frameB[vIdx] = BONE_FRAME_INDEX.pelvis;
      tubeBT.blendB[vIdx] = opts.yTop > 1.10 ? THREE.MathUtils.smoothstep(v, 0.08, 0.35) : 0;
      tubeBT.follow[vIdx] = yokeFollow;

      const att = opts.attachRule ? opts.attachRule(r, c, v, theta, wp, vIdx) : null;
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
    shearEdges,
    bendEdges: [],
    attachments,
    boneTransport: tubeBT,
    weave: opts.weave ?? 'cotton',
    pattern: opts.pattern,
    stiffnessScale: opts.stiffnessScale ?? 1.0,
    windScale: opts.windScale ?? 1.1,
    preservePleatAngles: opts.preservePleatAngles ?? 0,
    tailorShrink: opts.tailorShrink ?? 1.0,
    layer: opts.layer ?? 1,
    skinOffset: opts.skinOffset,
    ignoreColliderTags: opts.ignoreColliderTags,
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
  layer = 2,
): ClothPanelSpec {
  const rows = pointsAlongLength.length - 1;
  const cols = 3;
  const { indices, stretchEdges, shearEdges, stride } = createGridTopology(rows, cols, false);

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
    shearEdges,
    bendEdges: [],
    attachments,
    weave: 'silk',
    stiffnessScale: 0.45,
    windScale,
    layer,
    skinOffset: 0.010,
  };
}

// ============================================================================
// Master Garment Builder Dispatch (All 25 Garments!)
// ============================================================================

export function buildGarment(
  id: GarmentId,
  L: RigLandmarks,
  options: GarmentOptions,
): BuiltGarment {
  switch (id) {
    case 'nhat_binh':
      return buildNhatBinh(L, options, true);
    case 'nhat_binh_top':
      return buildNhatBinh(L, options, false);
    case 'ao_dai':
      return buildAoDai(L, options, true);
    case 'ao_dai_top':
      return buildAoDai(L, options, false);
    case 'yukata':
      return buildJapaneseRobe(L, options, 'yukata');
    case 'kimono':
      return buildJapaneseRobe(L, options, 'kimono');
    case 'haori':
      return buildHaori(L, options);
    case 'hanbok':
      return buildHanbok(L, options, true, true);
    case 'hanbok_jeogori':
      return buildHanbok(L, options, true, false);
    case 'hanbok_chima':
      return buildHanbok(L, options, false, true);
    case 'hanfu':
      return buildHanfu(L, options, true, true);
    case 'hanfu_top':
      return buildHanfu(L, options, true, false);
    case 'hanfu_mamianqun':
      return buildMamianqun(L, options);
    case 'hakama':
      return buildHakama(L, options);
    case 'ao_dai_trousers':
      return buildTailoredTrousers(L, 'primary', options.fit, 1.04, 0.055, 'silk', 1);
    case 'victorian':
      return buildVictorianDress(L, options, true, true);
    case 'victorian_bodice':
      return buildVictorianDress(L, options, true, false);
    case 'victorian_skirt':
      return buildVictorianDress(L, options, false, true);
    case 'grecian':
      return buildGrecianChiton(L, options);
    case 'cloak':
      return buildShoulderCloak(L, options);
    case 'shirt':
      return buildModernShirt(L, options);
    case 'coat':
      return buildTrenchCoat(L, options);
    case 'down_jacket':
      return buildDownJacket(L, options);
    case 'pleated_skirt':
      return buildPleatedSkirt(L, options);
    case 'long_skirt':
      return buildLongSkirt(L, options);
    case 'trousers':
      return buildWideTrousers(L, options);
  }
}

// ============================================================================
// 1. NHẬT BÌNH (Vietnamese Nguyễn Dynasty Royal Robe — Tailored Shoulders & Ngũ Sắc!)
// ============================================================================
function buildNhatBinh(L: RigLandmarks, options: GarmentOptions, includeInnerSkirt = true): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const robeBottom = THREE.MathUtils.lerp(0.66, 0.16, (options.skirtLength - 30) / 70);

  if (includeInnerSkirt) {
    panels.push(
      buildContouredTube(L, {
        id: 'nhat_binh_inner_skirt',
        colorSlot: 'secondary',
        weave: 'silk',
        rows: 18,
        cols: 36,
        closedU: true,
        yTop: 1.06,
        yBottom: 0.10,
        easeProfile: (v, theta) => {
          const pleat = Math.sin(theta * 14) * 0.005 * v;
          const flare = THREE.MathUtils.lerp(0.007, 0.055, Math.pow(v, 0.9));
          return [flare + pleat, flare * 0.85 + pleat];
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
        stiffnessScale: 0.85,
        windScale: 0.75,
        layer: 0,
        skinOffset: 0.0045,
      }),
    );
  }

  const robe = buildTailoredTop(L, {
    idPrefix: 'nhat_binh',
    colorSlot: 'primary',
    weave: 'brocade',
    bodyPattern: options.showAccessory ? 'nhat_binh_robe' : 'plain',
    sleevePattern: options.showAccessory ? 'nhat_binh_sleeve' : 'plain',
    yBottom: robeBottom,
    armpitY: 1.19,
    splitFront: 'open',
    openFrontGap: 0.024,
    chestEase: 0.018,
    waistEase: 0.032,
    hipEase: 0.038,
    hemFlareX: 0.11,
    hemFlareZ: 0.095,
    frontNeckDrop: 0.058,
    backNeckDrop: 0.010,
    rectangularNeck: true,
    sleeves: {
      style: 'wide_straight',
      lengthRatio: 0.94,
      fullness: options.sleeveFullness * 1.02,
      hangingDrop: 0.14,
      stiffnessScale: 1.15,
      windScale: 1.15,
    },
    stiffnessScale: 1.2,
    windScale: 0.95,
    tailorShrink: 0.985,
    layer: 1,
    skinOffset: includeInnerSkirt ? 0.009 : 0.006,
  });

  panels.push(...robe.panels);
  stitches.push(...robe.stitches);
  return { panels, stitches, extraColliders: () => [] };
}

// ============================================================================
// 2. ÁO DÀI (Form-Fitting Continuous Raglan Tunic, Seamless Split Tà & Flowing Trousers!)
// ============================================================================
function buildAoDai(L: RigLandmarks, options: GarmentOptions, includeTrousers = true): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const panelBottom = THREE.MathUtils.lerp(0.54, 0.14, (options.skirtLength - 30) / 70);

  const easeChest = options.fit === 'slim' ? 0.009 : options.fit === 'loose' ? 0.022 : 0.014;
  const easeWaist = options.fit === 'slim' ? 0.009 : options.fit === 'loose' ? 0.028 : 0.015;
  const easeHip = options.fit === 'slim' ? 0.016 : options.fit === 'loose' ? 0.032 : 0.022;

  if (includeTrousers && options.showAccessory) {
    const tr = buildTailoredTrousers(L, 'secondary', 'loose', 1.04, 0.055, 'silk', 0);
    panels.push(...tr.panels);
    if (tr.stitches) stitches.push(...tr.stitches);
  }

  const sleeveStyle: SleeveStyle = options.sleeveFullness > 1.14 ? 'bell_curved' : 'fitted';
  const tunic = buildTailoredTop(L, {
    idPrefix: 'ao_dai',
    colorSlot: 'primary',
    weave: 'silk',
    yBottom: panelBottom,
    armpitY: 1.22,
    splitFront: 'closed',
    // Iconic Vietnamese Áo Dài high side slits! Continuous front & back tà split cleanly at waist!
    sideSlitY: 1.05,
    chestEase: easeChest,
    waistEase: easeWaist,
    hipEase: easeHip,
    hemFlareX: 0.055,
    hemFlareZ: 0.038,
    frontNeckDrop: options.collarStyle === 'traditional' ? 0.014 : 0.048,
    backNeckDrop: 0.008,
    collar:
      options.collarStyle === 'traditional'
        ? { type: 'mandarin', colorSlot: 'primary', weave: 'silk', height: 0.036 }
        : undefined,
    sleeves: {
      style: sleeveStyle,
      lengthRatio: 0.96,
      fullness: options.sleeveFullness * 0.92,
      hangingDrop: 0.07,
      stiffnessScale: 0.8,
      windScale: 1.0,
    },
    bodyRows: 24,
    stiffnessScale: 0.72,
    windScale: 1.55,
    tailorShrink: options.fit === 'slim' ? 0.955 : 0.975,
    layer: 1,
    skinOffset: includeTrousers && options.showAccessory ? 0.0095 : 0.0055,
  });

  panels.push(...tunic.panels);
  stitches.push(...tunic.stitches);
  return { panels, stitches, extraColliders: () => [] };
}

// ============================================================================
// 3 & 4. YUKATA & KIMONO (Cross-Wrapped Migi-Mae, Clean Eri Collar, Cinched Obi & Hanging Sleeves!)
// ============================================================================
function buildJapaneseRobe(
  L: RigLandmarks,
  options: GarmentOptions,
  variant: 'yukata' | 'kimono',
): BuiltGarment {
  const isKimono = variant === 'kimono';
  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const hemY = isKimono
    ? THREE.MathUtils.lerp(0.45, 0.08, (options.skirtLength - 30) / 70)
    : 0.14;

  const robe = buildTailoredTop(L, {
    idPrefix: variant,
    colorSlot: 'primary',
    weave: isKimono ? 'silk' : 'cotton',
    yBottom: hemY,
    armpitY: 1.20,
    splitFront: 'wrap',
    wrapOverlap: 0.24,
    chestEase: 0.016,
    waistEase: 0.018,
    hipEase: 0.016,
    hemFlareX: 0.012, // Authentic straight slender Japanese kimono column!
    hemFlareZ: 0.010,
    frontNeckDrop: 0.078,
    backNeckDrop: 0.022,
    waistBeltY: 1.03,
    waistBeltStrength: 0.45,
    collar: {
      type: 'kimono_eri',
      colorSlot: 'secondary',
      weave: 'silk',
    },
    sleeves: {
      style: 'hanging_rectangular',
      lengthRatio: isKimono ? 0.90 : 0.78,
      fullness: options.sleeveFullness,
      hangingDrop: isKimono ? 0.24 : 0.16,
      stiffnessScale: isKimono ? 0.75 : 1.05,
      windScale: isKimono ? 1.55 : 1.15,
    },
    bodyRows: 24,
    stiffnessScale: isKimono ? 0.92 : 1.15,
    windScale: isKimono ? 0.85 : 0.9,
    tailorShrink: 0.975,
    layer: 1,
    skinOffset: 0.0064,
  });
  panels.push(...robe.panels);
  stitches.push(...robe.stitches);

  // Structured Obi Sash + Physics Back Tails
  if (options.showAccessory) {
    const obiTop = isKimono ? 1.135 : 1.105;
    const obiBot = isKimono ? 0.945 : 0.975;
    panels.push(
      buildContouredTube(L, {
        id: `${variant}_obi`,
        colorSlot: 'accent',
        weave: 'brocade',
        rows: 5,
        cols: 32,
        closedU: true,
        yTop: obiTop,
        yBottom: obiBot,
        easeProfile: () => [0.020, 0.020],
        attachRule: (_r, _c, _v, _t, p, idx) => ({
          vertexIndex: idx,
          frameA: 'pelvis',
          offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
          strength: 0.88,
        }),
        stiffnessScale: 2.2,
        windScale: 0.08,
        layer: 2,
        skinOffset: 0.014,
      }),
    );

    const backSurf = sampleTrunkSurface(L.cut, 1.02, Math.PI);
    const backCenter = bindTorsoToWorld(L, 0, 1.02, backSurf.z - 0.038);
    const tailLen = isKimono ? 0.32 : 0.22;
    for (const dir of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 7; i++) {
        const t = i / 7;
        pts.push(
          backCenter
            .clone()
            .add(new THREE.Vector3(dir * (0.036 + t * 0.05), -t * tailLen, -0.022 - Math.sin(t * Math.PI) * 0.02)),
        );
      }
      panels.push(
        buildRibbonPanel(
          L,
          `${variant}_obi_tail_${dir > 0 ? 'l' : 'r'}`,
          'accent',
          pts,
          isKimono ? 0.11 : 0.085,
          'pelvis',
          L.pelvisQuat,
          L.pelvis,
          [0, 1],
          0.9,
          2,
        ),
      );
    }
  }

  // Sculpted back obi bow pillow & obijime cord
  const rigidMeshes: BuiltGarment['rigidMeshes'] = options.showAccessory
    ? (Lm, pal) => {
        const g = new THREE.Group();
        const obiMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.72 });
        const trimMat = new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.58 });
        const backS = sampleTrunkSurface(Lm.cut, 1.03, Math.PI);

        const bow = new THREE.Mesh(
          new THREE.BoxGeometry(isKimono ? 0.20 : 0.17, isKimono ? 0.18 : 0.10, 0.055),
          obiMat,
        );
        bow.userData.colorSlot = 'accent';
        const localBack = new THREE.Vector3(0, 0.14, backS.z - 0.044)
          .applyQuaternion(Lm.pelvisQuat)
          .add(Lm.pelvis);
        bow.position.copy(localBack);
        bow.quaternion.copy(Lm.pelvisQuat);
        bow.castShadow = true;
        g.add(bow);

        const cord = new THREE.Mesh(
          new THREE.TorusGeometry(Lm.waistRadiusX + 0.024, 0.006, 10, 32),
          trimMat,
        );
        cord.userData.colorSlot = 'trim';
        cord.rotation.x = Math.PI / 2;
        cord.scale.set(1, (Lm.waistRadiusZ + 0.024) / (Lm.waistRadiusX + 0.024), 1);
        const cordPos = new THREE.Vector3(0, 0.14, 0).applyQuaternion(Lm.pelvisQuat).add(Lm.pelvis);
        cord.position.copy(cordPos);
        g.add(cord);

        return g;
      }
    : undefined;

  return { panels, stitches, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 5. HANBOK (Cropped Tailored Jeogori, Curved Baerae Sleeves, Goreum & Graceful Dome Chima)
// ============================================================================
function buildHanbok(
  L: RigLandmarks,
  options: GarmentOptions,
  includeTop = true,
  includeBottom = true,
): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const vol = options.skirtVolume;
  const skirtBottom = THREE.MathUtils.lerp(0.46, 0.08, (options.skirtLength - 30) / 70);

  if (includeBottom) {
    panels.push(
      buildContouredTube(L, {
        id: 'hanbok_chima',
        colorSlot: 'primary',
        weave: 'silk',
        rows: 22,
        cols: 52,
        closedU: true,
        yTop: 1.155,
        yBottom: skirtBottom,
        easeProfile: (v, theta) => {
          // Contoured high empire waist below bust expanding gracefully into pleated silk bell!
          const bell = Math.pow(Math.sin(v * Math.PI * 0.52), 0.78);
          const pleat = Math.sin(theta * 24) * (0.006 + 0.015 * v);
          const easeX = THREE.MathUtils.lerp(0.012, 0.24 * vol, bell) + pleat;
          const easeZ = THREE.MathUtils.lerp(0.014, 0.22 * vol, bell) + pleat;
          return [easeX, easeZ];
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
        stiffnessScale: 1.05,
        windScale: 1.2,
        preservePleatAngles: 0.42,
        layer: 0,
        skinOffset: 0.0055,
      }),
    );
  }

  if (includeTop) {
    const topSlot: ClothPanelSpec['colorSlot'] = includeBottom ? 'secondary' : 'primary';
    const jeogori = buildTailoredTop(L, {
      idPrefix: 'hanbok',
      colorSlot: topSlot,
      weave: 'silk',
      yBottom: 1.145,
      armpitY: 1.21,
      splitFront: 'wrap',
      wrapOverlap: 0.22,
      chestEase: 0.016,
      waistEase: 0.018,
      hipEase: 0.018,
      frontNeckDrop: 0.068,
      backNeckDrop: 0.014,
      collar: {
        type: 'hanbok_dongjeong',
        colorSlot: 'trim',
        weave: 'cotton',
      },
      sleeves: {
        style: 'bell_curved',
        lengthRatio: 0.94,
        fullness: options.sleeveFullness * 0.94,
        hangingDrop: 0.10,
        stiffnessScale: 1.05,
        windScale: 1.0,
      },
      bodyRows: 8,
      stiffnessScale: 1.1,
      windScale: 0.7,
      layer: 1,
      skinOffset: includeBottom ? 0.0095 : 0.0058,
      ignoreColliderTags: ['sokchima_dome'],
    });
    panels.push(...jeogori.panels);
    stitches.push(...jeogori.stitches);

    if (options.showAccessory) {
      const frontSurf = sampleTrunkSurface(L.cut, 1.18, -0.35);
      const tieOrigin = bindTorsoToWorld(L, frontSurf.x, 1.18, frontSurf.z + 0.025);
      for (const [idx, len, xDrift] of [
        [0, 0.44, -0.028],
        [1, 0.34, 0.022],
      ] as const) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          pts.push(tieOrigin.clone().add(new THREE.Vector3(xDrift * t, -len * t, 0.018 + t * 0.055)));
        }
        panels.push(
          buildRibbonPanel(
            L,
            `hanbok_goreum_${idx}`,
            'accent',
            pts,
            0.042,
            'torso',
            L.torsoQuat,
            L.chest,
            [0],
            2.1,
            2,
          ),
        );
      }
    }
  }

  // Subtle lower petticoat support BELOW waist (never bloats chest or hits sleeves!)
  const extraColliders = (Lm: RigLandmarks): BodyCollider[] =>
    includeBottom
      ? [
          {
            type: 'ellipsoid',
            a: Lm.pelvis.clone().add(new THREE.Vector3(0, -0.34, 0)),
            r: 0.40 * vol,
            radii: new THREE.Vector3(0.27 * vol, 0.42, 0.25 * vol),
            quat: Lm.pelvisQuat.clone(),
            invQuat: Lm.pelvisQuat.clone().invert(),
            tag: 'sokchima_dome',
          },
        ]
      : [];

  return { panels, stitches, extraColliders };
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
  const stitches: SeamStitchSpec[] = [];
  const skirtBottom = THREE.MathUtils.lerp(0.45, 0.07, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  if (includeBottom) {
    panels.push(
      buildContouredTube(L, {
        id: 'hanfu_skirt',
        colorSlot: 'primary',
        weave: 'silk',
        pattern: 'hanfu_hem',
        rows: 22,
        cols: 52,
        closedU: true,
        yTop: 1.14,
        yBottom: skirtBottom,
        easeProfile: (v, theta) => {
          const pleat = Math.sin(theta * 22) * (0.006 + 0.015 * v);
          const flare = THREE.MathUtils.lerp(0.012, 0.19 * vol, Math.pow(v, 0.88));
          return [flare + pleat, flare * 0.88 + pleat];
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
        stiffnessScale: 0.68,
        windScale: 1.45,
        preservePleatAngles: 0.45,
        layer: 1,
        skinOffset: 0.0065,
      }),
    );

    panels.push(
      buildContouredTube(L, {
        id: 'hanfu_sash',
        colorSlot: 'accent',
        weave: 'silk',
        rows: 3,
        cols: 32,
        closedU: true,
        yTop: 1.155,
        yBottom: 1.105,
        easeProfile: () => [0.018, 0.018],
        attachRule: (_r, _c, _v, _t, p, idx) => ({
          vertexIndex: idx,
          frameA: 'torso',
          offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
          strength: 0.9,
        }),
        stiffnessScale: 1.5,
        windScale: 0.15,
        layer: 2,
        skinOffset: 0.012,
      }),
    );

    const fSurf = sampleTrunkSurface(L.cut, 1.12, 0);
    const sashOrigin = bindTorsoToWorld(L, 0, 1.12, fSurf.z + 0.026);
    for (const dir of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        pts.push(sashOrigin.clone().add(new THREE.Vector3(dir * (0.018 + t * 0.036), -t * 0.54, 0.012 + t * 0.03)));
      }
      panels.push(
        buildRibbonPanel(
          L,
          `hanfu_waist_tail_${dir > 0 ? 'l' : 'r'}`,
          'accent',
          pts,
          0.036,
          'torso',
          L.torsoQuat,
          L.chest,
          [0],
          2.2,
          2,
        ),
      );
    }
  }

  if (includeTop) {
    const topSlot: ClothPanelSpec['colorSlot'] = includeBottom ? 'secondary' : 'primary';
    const blouse = buildTailoredTop(L, {
      idPrefix: 'hanfu',
      colorSlot: topSlot,
      weave: 'silk',
      yBottom: includeBottom ? 1.10 : 0.84,
      armpitY: 1.20,
      splitFront: 'wrap',
      wrapOverlap: 0.24,
      chestEase: 0.014,
      waistEase: 0.014,
      hipEase: 0.020,
      frontNeckDrop: 0.075,
      backNeckDrop: 0.016,
      collar: {
        type: 'kimono_eri',
        colorSlot: 'accent',
        weave: 'silk',
      },
      sleeves: {
        style: 'bell_curved',
        lengthRatio: 0.95,
        fullness: options.sleeveFullness * 1.08,
        hangingDrop: 0.20,
        stiffnessScale: 0.58,
        windScale: 1.75,
      },
      bodyRows: includeBottom ? 8 : 16,
      stiffnessScale: 0.72,
      windScale: 0.8,
      layer: 0,
      skinOffset: 0.005,
    });
    panels.push(...blouse.panels);
    stitches.push(...blouse.stitches);

    if (options.showAccessory) {
      const piboPts: THREE.Vector3[] = [];
      const segs = 26;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        if (t < 0.32) {
          const lt = t / 0.32;
          piboPts.push(
            L.leftElbow
              .clone()
              .add(new THREE.Vector3(0.065 * (1 - lt), -0.52 * (1 - lt), 0.03))
              .lerp(L.leftShoulder.clone().add(new THREE.Vector3(0.01, 0.042, -0.02)), lt),
          );
        } else if (t <= 0.68) {
          const mt = (t - 0.32) / 0.36;
          const leftTop = L.leftShoulder.clone().add(new THREE.Vector3(0.01, 0.042, -0.03));
          const backMid = L.neckBase.clone().add(new THREE.Vector3(0, -0.05, -0.10));
          const rightTop = L.rightShoulder.clone().add(new THREE.Vector3(-0.01, 0.042, -0.03));
          const p1 = leftTop.clone().lerp(backMid, mt);
          const p2 = backMid.clone().lerp(rightTop, mt);
          piboPts.push(p1.lerp(p2, mt));
        } else {
          const rt = (t - 0.68) / 0.32;
          piboPts.push(
            L.rightShoulder
              .clone()
              .add(new THREE.Vector3(-0.01, 0.042, -0.02))
              .lerp(L.rightElbow.clone().add(new THREE.Vector3(-0.065, -0.52, 0.03)), rt),
          );
        }
      }

      const piboSpec = buildRibbonPanel(
        L,
        'hanfu_pibo',
        'trim',
        piboPts,
        0.095,
        'torso',
        L.torsoQuat,
        L.chest,
        [],
        2.4,
        2,
      );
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
            strength: 0.72,
          });
        }
      }
      panels.push(piboSpec);
    }
  }

  return { panels, stitches, extraColliders: () => [] };
}

// ============================================================================
// 7. VICTORIAN DRESS (Sculpted Corset Bodice, Leg-of-Mutton Sleeves & Crinoline Gown)
// ============================================================================
function buildVictorianDress(
  L: RigLandmarks,
  options: GarmentOptions,
  includeTop = true,
  includeBottom = true,
): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const vol = options.skirtVolume;
  const skirtBottom = THREE.MathUtils.lerp(0.42, 0.06, (options.skirtLength - 30) / 70);
  const isHighCollar = options.collarStyle === 'traditional';

  if (includeTop) {
    const bodiceSlot: ClothPanelSpec['colorSlot'] = includeBottom ? 'secondary' : 'primary';
    const bodice = buildTailoredTop(L, {
      idPrefix: 'victorian',
      colorSlot: bodiceSlot,
      weave: 'brocade',
      yBottom: 1.00,
      armpitY: 1.22,
      splitFront: 'closed',
      chestEase: 0.008,
      waistEase: 0.007, // Sculpted Victorian corset waist nip!
      hipEase: 0.010,
      frontNeckDrop: isHighCollar ? 0.014 : 0.088,
      backNeckDrop: isHighCollar ? 0.008 : 0.036,
      collar: isHighCollar
        ? { type: 'mandarin', colorSlot: 'accent', weave: 'brocade', height: 0.036 }
        : undefined,
      sleeves: {
        style: 'puff_gigot',
        lengthRatio: isHighCollar ? 0.94 : 0.48,
        fullness: options.sleeveFullness * 1.12,
        stiffnessScale: 1.4,
        windScale: 0.7,
      },
      bodyRows: 12,
      stiffnessScale: 1.65,
      windScale: 0.2,
      tailorShrink: 0.955,
      layer: 1,
      skinOffset: 0.0055,
      ignoreColliderTags: ['victorian_crinoline', 'victorian_overskirt_support'],
    });
    panels.push(...bodice.panels);
    stitches.push(...bodice.stitches);
  }

  if (includeBottom) {
    panels.push(
      buildContouredTube(L, {
        id: 'victorian_crinoline_skirt',
        colorSlot: 'primary',
        weave: 'brocade',
        pattern: 'victorian_damask',
        rows: 22,
        cols: 54,
        closedU: true,
        yTop: 1.03,
        yBottom: skirtBottom,
        easeProfile: (v, theta) => {
          const bell = Math.pow(Math.sin(v * Math.PI * 0.54), 0.76);
          const backFactor = Math.max(0, -Math.cos(theta));
          const bustle = backFactor * 0.11 * vol * Math.sin(v * Math.PI * 0.85);
          const pleats = Math.sin(theta * 24) * (0.006 + 0.012 * v);
          const easeX = THREE.MathUtils.lerp(0.009, 0.30 * vol, bell) + pleats;
          const easeZ = THREE.MathUtils.lerp(0.010, 0.28 * vol, bell) + bustle + pleats;
          return [easeX, easeZ, 0, -bustle * 0.32];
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
        stiffnessScale: 1.25,
        windScale: 0.9,
        preservePleatAngles: 0.38,
        layer: 0,
        skinOffset: 0.0055,
        ignoreColliderTags: ['victorian_overskirt_support'],
      }),
    );

    if (options.showAccessory) {
      panels.push(
        buildContouredTube(L, {
          id: 'victorian_overskirt',
          colorSlot: 'secondary',
          weave: 'brocade',
          rows: 13,
          cols: 44,
          closedU: true,
          yTop: 1.025,
          yBottom: 0.56,
          easeProfile: (v, theta) => {
            const backFactor = Math.max(0, -Math.cos(theta));
            const swag = Math.sin(theta * 2 - Math.PI / 2) * 0.036 * v;
            const bustle = backFactor * 0.12 * vol * v;
            const ruffle = Math.sin(theta * 18) * 0.010 * v;
            const easeX = THREE.MathUtils.lerp(0.018, 0.31 * vol, Math.pow(v, 0.72)) + ruffle;
            const easeZ = THREE.MathUtils.lerp(0.018, 0.29 * vol, Math.pow(v, 0.72)) + bustle + ruffle;
            return [easeX, easeZ, swag, -bustle * 0.34];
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
          windScale: 1.0,
          layer: 2,
          skinOffset: 0.012,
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
            a: Lm.pelvis.clone().add(new THREE.Vector3(0, -0.38, -0.04 * vol)),
            r: 0.45 * vol,
            radii: new THREE.Vector3(0.32 * vol, 0.44, 0.34 * vol),
            quat: Lm.pelvisQuat.clone(),
            invQuat: Lm.pelvisQuat.clone().invert(),
            tag: 'victorian_crinoline',
          },
          {
            type: 'ellipsoid',
            a: Lm.pelvis.clone().add(new THREE.Vector3(0, -0.34, -0.045 * vol)),
            r: 0.50 * vol,
            radii: new THREE.Vector3(0.37 * vol, 0.45, 0.39 * vol),
            quat: Lm.pelvisQuat.clone(),
            invQuat: Lm.pelvisQuat.clone().invert(),
            tag: 'victorian_overskirt_support',
          },
        ]
      : [];

  return { panels, stitches, extraColliders };
}

// ============================================================================
// 8. HAORI, MAMIANQUN & HAKAMA (Traditional Tops & Pleated Bottoms)
// ============================================================================
function buildHaori(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.84, 0.48, (options.skirtLength - 30) / 70);
  const haori = buildTailoredTop(L, {
    idPrefix: 'haori',
    colorSlot: 'primary',
    weave: 'silk',
    yBottom: hemY,
    armpitY: 1.19,
    splitFront: 'open',
    openFrontGap: 0.035,
    chestEase: 0.018,
    waistEase: 0.028,
    hipEase: 0.030,
    hemFlareX: 0.035,
    hemFlareZ: 0.025,
    frontNeckDrop: 0.068,
    backNeckDrop: 0.012,
    collar: {
      type: 'kimono_eri',
      colorSlot: 'primary',
      weave: 'silk',
    },
    sleeves: {
      style: 'hanging_rectangular',
      lengthRatio: 0.80,
      fullness: options.sleeveFullness,
      hangingDrop: 0.16,
      stiffnessScale: 1.05,
      windScale: 1.2,
    },
    stiffnessScale: 1.1,
    windScale: 1.05,
    layer: 1,
    skinOffset: 0.006,
  });
  return { panels: haori.panels, stitches: haori.stitches, extraColliders: () => [] };
}

function buildMamianqun(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.45, 0.08, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  const panel = buildContouredTube(L, {
    id: 'hanfu_mamianqun',
    colorSlot: 'primary',
    weave: 'brocade',
    pattern: 'hanfu_hem',
    rows: 22,
    cols: 64,
    closedU: true,
    yTop: 1.05,
    yBottom: hemY,
    easeProfile: (v, theta) => {
      // Contoured waist yoke -> flat smooth front & back horse-face panels + crisp accordion side pleats!
      const pleatStart = THREE.MathUtils.smoothstep(v, 0.04, 0.18);
      const sideMask = THREE.MathUtils.smoothstep(Math.abs(Math.sin(theta)), 0.34, 0.56);
      const saw = Math.asin(Math.sin(theta * 28)) / (Math.PI / 2);
      const pleatAmp = pleatStart * sideMask * (0.008 + 0.022 * v) * vol;
      const flareX = THREE.MathUtils.lerp(0.007, 0.20 * vol, Math.pow(v, 0.88)) + pleatAmp * saw;
      const flareZ = THREE.MathUtils.lerp(0.007, 0.14 * vol, Math.pow(v, 0.88)) + pleatAmp * saw * 0.45;
      return [flareX, flareZ];
    },
    attachRule: (r, _c, _v, _t, p, idx) =>
      r <= 1
        ? {
            vertexIndex: idx,
            frameA: 'pelvis',
            offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
            strength: r === 0 ? 1.0 : 0.55,
          }
        : null,
    stiffnessScale: 1.35,
    windScale: 1.2,
    preservePleatAngles: 0.80,
    layer: 1,
    skinOffset: 0.0055,
  });

  return { panels: [panel], extraColliders: () => [] };
}

function buildHakama(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.45, 0.08, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;
  const panels: ClothPanelSpec[] = [];

  panels.push(
    buildContouredTube(L, {
      id: 'hakama_waistband',
      colorSlot: 'accent',
      weave: 'cotton',
      rows: 4,
      cols: 36,
      closedU: true,
      yTop: 1.075,
      yBottom: 1.015,
      easeProfile: () => [0.011, 0.011],
      attachRule: (_r, _c, _v, _t, p, idx) => ({
        vertexIndex: idx,
        frameA: 'pelvis',
        offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
        strength: 0.95,
      }),
      stiffnessScale: 2.0,
      windScale: 0.08,
      layer: 2,
      skinOffset: 0.009,
    }),
  );

  panels.push(
    buildContouredTube(L, {
      id: 'hakama_pleats',
      colorSlot: 'primary',
      weave: 'wool',
      pattern: 'hakama_weave',
      rows: 22,
      cols: 60,
      closedU: true,
      yTop: 1.025,
      yBottom: hemY,
      easeProfile: (v, theta) => {
        const pleatStart = THREE.MathUtils.smoothstep(v, 0.02, 0.14);
        const deepPleat = pleatStart * Math.cos(theta * 10) * (0.014 + 0.014 * v);
        const flareX = THREE.MathUtils.lerp(0.009, 0.17 * vol, v) + deepPleat;
        const flareZ = THREE.MathUtils.lerp(0.009, 0.11 * vol, v) + deepPleat * 0.65;
        return [flareX, flareZ];
      },
      attachRule: (r, _c, _v, _t, p, idx) =>
        r <= 1
          ? {
              vertexIndex: idx,
              frameA: 'pelvis',
              offsetA: worldToBoneLocal(p, L.pelvis, L.pelvisQuat),
              strength: r === 0 ? 1.0 : 0.55,
            }
          : null,
      stiffnessScale: 1.45,
      windScale: 1.05,
      preservePleatAngles: 0.78,
      layer: 1,
      skinOffset: 0.0055,
    }),
  );

  return { panels, extraColliders: () => [] };
}

// ============================================================================
// 9. GRECIAN CHITON (Clavicle-Pinned Classical Drapery — Showcases Shoulder Position!)
// ============================================================================
function buildGrecianChiton(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const hemY = THREE.MathUtils.lerp(0.46, 0.08, (options.skirtLength - 30) / 70);

  panels.push(
    buildContouredTube(L, {
      id: 'grecian_chiton',
      colorSlot: 'primary',
      weave: 'linen',
      rows: 26,
      cols: 44,
      closedU: true,
      yTop: 1.395,
      yBottom: hemY,
      easeProfile: (v, theta, y) => {
        const shoulderProx = Math.abs(Math.sin(theta));
        // Natural classical cowl sag between the two clavicle clasps
        const cowlDip = v < 0.24 ? -(1 - shoulderProx) * 0.072 * (1 - v / 0.24) : 0;
        const drapeFolds = Math.sin(theta * 16) * (0.007 + 0.011 * v);
        const waistPinch = Math.exp(-Math.pow((y - 1.07) / 0.07, 2)) * 0.018;
        const flare = THREE.MathUtils.lerp(0.022, 0.11, Math.pow(v, 0.9));
        return [Math.max(0.008, flare - waistPinch) + drapeFolds, Math.max(0.008, flare * 0.88 - waistPinch) + drapeFolds, cowlDip];
      },
      attachRule: (r, _c, _v, theta, p, idx) => {
        // Pin specifically at the two shoulder fibula clasps so lifting one shoulder pulls diagonal cowl folds!
        if (r === 0 && Math.abs(Math.sin(theta)) > 0.78) {
          return makeShoulderBlendedAttachment(idx, p, L, 1.0);
        }
        if (Math.abs(p.y - (L.waist.y + 0.04)) < 0.025) {
          return {
            vertexIndex: idx,
            frameA: 'torso',
            offsetA: worldToBoneLocal(p, L.chest, L.torsoQuat),
            strength: 0.35,
          };
        }
        return null;
      },
      stiffnessScale: 0.52,
      windScale: 1.55,
      layer: 1,
      skinOffset: 0.0055,
    }),
  );

  if (options.showAccessory) {
    panels.push(
      buildContouredTube(L, {
        id: 'grecian_apoptygma',
        colorSlot: 'secondary',
        weave: 'linen',
        rows: 14,
        cols: 38,
        closedU: true,
        yTop: 1.398,
        yBottom: 0.84,
        easeProfile: (v, theta) => {
          const shoulderProx = Math.abs(Math.sin(theta));
          const cowlDip = v < 0.32 ? -(1 - shoulderProx) * 0.062 * (1 - v / 0.32) : 0;
          const wave = Math.sin(theta * 14) * 0.011 * v;
          const flare = THREE.MathUtils.lerp(0.030, 0.068, v);
          return [flare + wave, flare * 0.92 + wave, cowlDip];
        },
        attachRule: (r, _c, _v, theta, p, idx) =>
          r === 0 && Math.abs(Math.sin(theta)) > 0.76
            ? makeShoulderBlendedAttachment(idx, p, L, 1.0)
            : null,
        stiffnessScale: 0.48,
        windScale: 1.75,
        layer: 2,
        skinOffset: 0.0105,
      }),
    );
  }

  const rigidMeshes: BuiltGarment['rigidMeshes'] = (Lm, pal) => {
    const g = new THREE.Group();
    const goldMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.35, metalness: 0.45 });
    for (const sPos of [Lm.leftClavicleMid, Lm.rightClavicleMid]) {
      const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), goldMat);
      clasp.userData.colorSlot = 'accent';
      clasp.scale.set(1.2, 0.65, 1.2);
      clasp.position.copy(sPos).add(new THREE.Vector3(0, 0.025, 0.006));
      g.add(clasp);
    }
    if (options.showAccessory) {
      const cord = new THREE.Mesh(
        new THREE.TorusGeometry(Lm.waistRadiusX + 0.016, 0.006, 10, 32),
        goldMat,
      );
      cord.userData.colorSlot = 'accent';
      cord.rotation.x = Math.PI / 2;
      cord.scale.set(1, (Lm.waistRadiusZ + 0.016) / (Lm.waistRadiusX + 0.016), 1);
      cord.position.copy(Lm.waist).add(new THREE.Vector3(0, 0.04, 0));
      g.add(cord);
    }
    return g;
  };

  return { panels, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 10. SHOULDER CLOAK & FITTED INNER TUNIC (Clavicle-Hugging Mantle!)
// ============================================================================
function buildShoulderCloak(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const panels: ClothPanelSpec[] = [];
  const stitches: SeamStitchSpec[] = [];
  const cloakBottom = THREE.MathUtils.lerp(0.55, 0.12, (options.skirtLength - 30) / 70);

  if (options.showAccessory) {
    const tunic = buildTailoredTop(L, {
      idPrefix: 'cloak_tunic',
      colorSlot: 'secondary',
      weave: 'linen',
      yBottom: 0.68,
      armpitY: 1.22,
      splitFront: 'closed',
      chestEase: 0.012,
      waistEase: 0.014,
      hipEase: 0.020,
      hemFlareX: 0.035,
      hemFlareZ: 0.025,
      frontNeckDrop: 0.036,
      waistBeltY: 1.03,
      waistBeltStrength: 0.45,
      sleeves: {
        style: 'fitted',
        lengthRatio: 0.92,
        fullness: 0.92,
        stiffnessScale: 0.9,
        windScale: 0.65,
      },
      stiffnessScale: 0.85,
      windScale: 0.65,
      layer: 0,
      skinOffset: 0.0048,
    });
    panels.push(...tunic.panels);
    stitches.push(...tunic.stitches);
  }

  // Sweeping shoulder-draped mantle hugging neck & sloping cleanly over both deltoids!
  panels.push(
    buildContouredTube(L, {
      id: 'shoulder_mantle',
      colorSlot: 'primary',
      weave: 'wool',
      rows: 24,
      cols: 42,
      closedU: false,
      angleStart: 0.30,
      angleEnd: Math.PI * 2 - 0.30,
      yTop: 1.41,
      yBottom: cloakBottom,
      easeProfile: (v, theta) => {
        // Row 0 hugs neck closely (+1.2cm), then drapes cleanly over shoulders & flares dramatically down back!
        const shoulderYoke = THREE.MathUtils.smoothstep(v, 0.0, 0.16);
        const flare = Math.pow(v, 0.82);
        const fold = Math.sin(theta * 12) * 0.018 * v;
        const easeX = 0.012 + shoulderYoke * 0.055 + flare * 0.28 + fold;
        const easeZ = 0.012 + shoulderYoke * 0.038 + flare * 0.24 + fold;
        return [easeX, easeZ, 0, -0.04 * flare];
      },
      attachRule: (r, _c, _v, _t, p, idx) => {
        if (r === 0) return makeShoulderBlendedAttachment(idx, p, L, 0.95);
        if (r === 1) return makeShoulderBlendedAttachment(idx, p, L, 0.48);
        return null;
      },
      stiffnessScale: 0.95,
      windScale: 1.65,
      layer: 2,
      skinOffset: 0.011,
    }),
  );

  const rigidMeshes: BuiltGarment['rigidMeshes'] = (Lm, pal) => {
    const g = new THREE.Group();
    const brassMat = new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.35, metalness: 0.5 });
    for (const sPos of [Lm.leftClavicleMid, Lm.rightClavicleMid]) {
      const brooch = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.008, 16), brassMat);
      brooch.userData.colorSlot = 'trim';
      brooch.rotation.x = Math.PI / 2;
      brooch.position.copy(sPos).add(new THREE.Vector3(0, 0.006, 0.062));
      g.add(brooch);
    }
    return g;
  };

  return { panels, stitches, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 11. MODERN SHIRT (HandRef Signature Garment! Cut, Fit, Sleeves, Buttons 1..7)
// ============================================================================
function buildModernShirt(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const isSlim = options.fit === 'slim';
  const isLoose = options.fit === 'loose';

  const chestEase = isSlim ? 0.009 : isLoose ? 0.024 : 0.015;
  const waistEase = isSlim ? 0.012 : isLoose ? 0.036 : 0.024;
  const hipEase = isSlim ? 0.014 : isLoose ? 0.030 : 0.021;

  const lenRatio = options.sleeveLength === 'short' ? 0.42 : 0.96;
  const sleeveFull = isSlim ? 0.80 : isLoose ? 1.25 : 0.98;

  const shirt = buildTailoredTop(L, {
    idPrefix: 'shirt',
    colorSlot: 'primary',
    weave: 'cotton',
    yBottom: 0.75,
    armpitY: 1.215,
    splitFront: 'buttons',
    unbuttoned: options.unbuttoned,
    chestEase,
    waistEase,
    hipEase,
    frontNeckDrop: options.unbuttoned[0] ? 0.036 : 0.016,
    backNeckDrop: 0.008,
    shirttailHem: true,
    collar: {
      type: 'folded_shirt',
      colorSlot: 'secondary',
      weave: 'cotton',
      height: 0.028,
    },
    sleeves: {
      style: 'fitted',
      lengthRatio: lenRatio,
      fullness: sleeveFull,
      stiffnessScale: 1.0,
      windScale: 0.85,
    },
    bodyRows: 18,
    colsHalf: 10,
    stiffnessScale: 1.05,
    windScale: 0.9,
    tailorShrink: isSlim ? 0.96 : isLoose ? 0.992 : 0.978,
    layer: 1,
    skinOffset: 0.0068,
  });

  return { panels: shirt.panels, stitches: shirt.stitches, extraColliders: () => [] };
}

// ============================================================================
// 12. TRENCH COAT (Tailored Belted Lapel Outerwear)
// ============================================================================
function buildTrenchCoat(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.68, 0.24, (options.skirtLength - 30) / 70);

  const coat = buildTailoredTop(L, {
    idPrefix: 'coat',
    colorSlot: 'primary',
    weave: 'wool',
    yBottom: hemY,
    armpitY: 1.205,
    splitFront: options.showAccessory ? 'wrap' : 'open',
    wrapOverlap: 0.18,
    openFrontGap: 0.025,
    chestEase: 0.018,
    waistEase: options.showAccessory ? 0.014 : 0.028,
    hipEase: 0.024,
    hemFlareX: 0.11,
    hemFlareZ: 0.085,
    frontNeckDrop: 0.072,
    backNeckDrop: 0.010,
    waistBeltY: options.showAccessory ? 1.035 : undefined,
    waistBeltStrength: 0.52,
    collar: options.showAccessory
      ? { type: 'trench_lapel', colorSlot: 'secondary', weave: 'wool', height: 0.038 }
      : undefined,
    sleeves: {
      style: 'fitted',
      lengthRatio: 0.96,
      fullness: 1.22,
      stiffnessScale: 1.4,
      windScale: 0.65,
    },
    bodyRows: 22,
    stiffnessScale: 1.45,
    windScale: 0.85,
    tailorShrink: 0.98,
    layer: 1,
    skinOffset: 0.0065,
  });

  const rigidMeshes: BuiltGarment['rigidMeshes'] = options.showAccessory
    ? (Lm, pal) => {
        const g = new THREE.Group();
        const beltMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.52 });
        const belt = new THREE.Mesh(
          new THREE.CylinderGeometry(Lm.waistRadiusX + 0.019, Lm.waistRadiusX + 0.020, 0.042, 32, 1, true),
          beltMat,
        );
        belt.userData.colorSlot = 'accent';
        belt.scale.set(1, 1, (Lm.waistRadiusZ + 0.019) / (Lm.waistRadiusX + 0.019));
        belt.position.copy(Lm.waist);
        belt.quaternion.copy(Lm.pelvisQuat);
        g.add(belt);
        return g;
      }
    : undefined;

  return { panels: coat.panels, stitches: coat.stitches, extraColliders: () => [], rigidMeshes };
}

// ============================================================================
// 13. DOWN JACKET (Tailored Quilted Puffer Baffles & Insulated Stand Collar)
// ============================================================================
function buildDownJacket(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const jacket = buildTailoredTop(L, {
    idPrefix: 'puffer',
    colorSlot: 'primary',
    weave: 'cotton',
    yBottom: 0.78,
    armpitY: 1.20,
    splitFront: 'closed',
    chestEase: 0.024,
    waistEase: 0.026,
    hipEase: 0.022,
    frontNeckDrop: 0.012,
    backNeckDrop: 0.006,
    quiltedBaffles: true,
    collar: {
      type: 'stand_puffer',
      colorSlot: 'secondary',
      weave: 'cotton',
      height: 0.052,
    },
    sleeves: {
      style: 'puffer',
      lengthRatio: 0.95,
      fullness: options.sleeveFullness * 1.05,
      stiffnessScale: 1.6,
      windScale: 0.4,
    },
    bodyRows: 18,
    stiffnessScale: 1.75,
    windScale: 0.45,
    tailorShrink: 0.985,
    layer: 1,
    skinOffset: 0.007,
  });

  return { panels: jacket.panels, stitches: jacket.stitches, extraColliders: () => [] };
}

// ============================================================================
// 14. PLEATED SKIRT (Contoured Waist Yoke + Razor-Sharp Dihedral Knife Pleats!)
// ============================================================================
function buildPleatedSkirt(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const lenRatio = (options.skirtLength - 30) / 70;
  const hemY = THREE.MathUtils.lerp(0.60, 0.14, lenRatio);
  const vol = options.skirtVolume;

  const panel = buildContouredTube(L, {
    id: 'pleated_skirt',
    colorSlot: 'primary',
    weave: 'wool',
    rows: 20,
    cols: 64,
    closedU: true,
    yTop: 1.05,
    yBottom: hemY,
    easeProfile: (v, theta) => {
      // Smooth contoured waist/upper-hip yoke before crisp knife pleats flare out!
      const pleatMask = THREE.MathUtils.smoothstep(v, 0.04, 0.18);
      const saw = Math.asin(Math.sin(theta * 24)) / (Math.PI / 2);
      const pleatAmp = pleatMask * (0.007 + 0.021 * v) * vol;
      const flareX = THREE.MathUtils.lerp(0.006, 0.13 * vol + 0.08 * lenRatio, Math.pow(v, 0.92)) + saw * pleatAmp;
      const flareZ = THREE.MathUtils.lerp(0.006, 0.11 * vol + 0.06 * lenRatio, Math.pow(v, 0.92)) + saw * pleatAmp;
      return [flareX, flareZ];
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
    windScale: 1.45,
    preservePleatAngles: 0.84,
    layer: 1,
    skinOffset: 0.0052,
  });

  return { panels: [panel], extraColliders: () => [] };
}

// ============================================================================
// 15. LONG SKIRT (Contoured Hip Yoke -> Fluid Gravity-Draped A-Line Maxi Skirt!)
// ============================================================================
function buildLongSkirt(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const hemY = THREE.MathUtils.lerp(0.46, 0.08, (options.skirtLength - 30) / 70);
  const vol = options.skirtVolume;

  const panel = buildContouredTube(L, {
    id: 'long_skirt',
    colorSlot: 'primary',
    weave: 'silk',
    rows: 24,
    cols: 48,
    closedU: true,
    yTop: 1.05,
    yBottom: hemY,
    easeProfile: (v, theta) => {
      const wave = Math.sin(theta * 12) * 0.010 * Math.pow(v, 0.9);
      const flareX = THREE.MathUtils.lerp(0.006, 0.17 * vol, Math.pow(v, 1.05)) + wave;
      const flareZ = THREE.MathUtils.lerp(0.006, 0.14 * vol, Math.pow(v, 1.05)) + wave;
      return [flareX, flareZ];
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
    stiffnessScale: 0.65,
    windScale: 1.55,
    layer: 1,
    skinOffset: 0.0052,
  });

  return { panels: [panel], extraColliders: () => [] };
}

// ============================================================================
// 16. WIDE TROUSERS (Continuous Tailored 4-Panel Bifurcated Trousers + Belt!)
// ============================================================================
function buildWideTrousers(L: RigLandmarks, options: GarmentOptions): BuiltGarment {
  const built = buildTailoredTrousers(L, 'primary', options.fit, 1.055, 0.055, 'wool', 1);

  const rigidMeshes: BuiltGarment['rigidMeshes'] = options.showAccessory
    ? (Lm, pal) => {
        const g = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.52 });
        const belt = new THREE.Mesh(
          new THREE.CylinderGeometry(Lm.waistRadiusX + 0.012, Lm.waistRadiusX + 0.012, 0.032, 32, 1, true),
          mat,
        );
        belt.userData.colorSlot = 'accent';
        belt.scale.set(1, 1, (Lm.waistRadiusZ + 0.012) / (Lm.waistRadiusX + 0.012));
        belt.position.copy(Lm.waist).add(new THREE.Vector3(0, 0.01, 0));
        belt.quaternion.copy(Lm.pelvisQuat);
        g.add(belt);
        return g;
      }
    : undefined;

  return { ...built, rigidMeshes };
}
