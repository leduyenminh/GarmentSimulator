import * as THREE from 'three';

/**
 * Builds a smooth, continuous, anatomically sculpted SkinnedMesh human figure
 * (no BJD ball joints or disconnected primitive cylinders).
 *
 * Bone indices in the Skeleton:
 *  0: pelvis
 *  1: spine (waist)
 *  2: chest (ribcage/upper torso)
 *  3: neck
 *  4: head
 *  5: leftClavicle
 *  6: leftUpperArm
 *  7: leftForearm
 *  8: rightClavicle
 *  9: rightUpperArm
 * 10: rightForearm
 * 11: leftThigh
 * 12: leftShin
 * 13: rightThigh
 * 14: rightShin
 */

export interface SculptedHumanParts {
  trunkMesh: THREE.SkinnedMesh;
  leftArmMesh: THREE.SkinnedMesh;
  rightArmMesh: THREE.SkinnedMesh;
  leftLegMesh: THREE.SkinnedMesh;
  rightLegMesh: THREE.SkinnedMesh;
  skeleton: THREE.Skeleton;
  bones: {
    pelvis: THREE.Bone;
    spine: THREE.Bone;
    chest: THREE.Bone;
    neck: THREE.Bone;
    head: THREE.Bone;
    leftClavicle: THREE.Bone;
    leftUpperArm: THREE.Bone;
    leftForearm: THREE.Bone;
    rightClavicle: THREE.Bone;
    rightUpperArm: THREE.Bone;
    rightForearm: THREE.Bone;
    leftThigh: THREE.Bone;
    leftShin: THREE.Bone;
    rightThigh: THREE.Bone;
    rightShin: THREE.Bone;
  };
}

interface LoftRing {
  y: number;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  /** Optional angular shape modifier (theta: 0 = +Z front, PI/2 = +X left, PI = -Z back) */
  shape?: (theta: number, rx: number, rz: number) => [number, number];
  /** Up to 4 bone weights [boneIdx, weight] */
  weights: Array<[number, number]>;
}

/** Smoothly upsamples a control ring profile with Catmull-Rom spline interpolation for silky organic human anatomy */
function upsampleRings(control: LoftRing[], subdivisions = 2): LoftRing[] {
  if (subdivisions <= 1 || control.length < 3) return control;
  const out: LoftRing[] = [];
  const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) => {
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      0.5 *
      (2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
    );
  };

  for (let i = 0; i < control.length - 1; i++) {
    const r0 = control[Math.max(0, i - 1)];
    const r1 = control[i];
    const r2 = control[i + 1];
    const r3 = control[Math.min(control.length - 1, i + 2)];

    for (let s = 0; s < subdivisions; s++) {
      const t = s / subdivisions;
      if (s === 0) {
        out.push(r1);
      } else {
        // Blend bone weights smoothly between r1 and r2
        const wMap = new Map<number, number>();
        for (const [b, w] of r1.weights) wMap.set(b, (wMap.get(b) ?? 0) + w * (1 - t));
        for (const [b, w] of r2.weights) wMap.set(b, (wMap.get(b) ?? 0) + w * t);
        const weights = Array.from(wMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4);

        const shape1 = r1.shape;
        const shape2 = r2.shape;
        const blendedShape =
          shape1 || shape2
            ? (th: number, rx: number, rz: number): [number, number] => {
                const p1 = shape1 ? shape1(th, rx, rz) : [Math.sin(th) * rx, Math.cos(th) * rz];
                const p2 = shape2 ? shape2(th, rx, rz) : [Math.sin(th) * rx, Math.cos(th) * rz];
                return [p1[0] * (1 - t) + p2[0] * t, p1[1] * (1 - t) + p2[1] * t];
              }
            : undefined;

        out.push({
          y: catmull(r0.y, r1.y, r2.y, r3.y, t),
          cx: catmull(r0.cx, r1.cx, r2.cx, r3.cx, t),
          cz: catmull(r0.cz, r1.cz, r2.cz, r3.cz, t),
          rx: Math.max(0.006, catmull(r0.rx, r1.rx, r2.rx, r3.rx, t)),
          rz: Math.max(0.006, catmull(r0.rz, r1.rz, r2.rz, r3.rz, t)),
          shape: blendedShape,
          weights,
        });
      }
    }
  }
  out.push(control[control.length - 1]);
  return out;
}

function buildSkinnedLoft(
  controlRings: LoftRing[],
  radialSegs: number,
  capBottom: boolean,
  capTop: boolean,
  smoothSubdivs = 2,
): THREE.BufferGeometry {
  const rings = upsampleRings(controlRings, smoothSubdivs);
  const ringCount = rings.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  const pushWeights = (ws: Array<[number, number]>) => {
    let sum = 0;
    const padded: Array<[number, number]> = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
    for (let i = 0; i < Math.min(4, ws.length); i++) {
      padded[i] = ws[i];
      sum += ws[i][1];
    }
    const inv = sum > 1e-6 ? 1 / sum : 1;
    for (let i = 0; i < 4; i++) {
      skinIndices.push(padded[i][0]);
      skinWeights.push(padded[i][1] * inv);
    }
  };

  for (let r = 0; r < ringCount; r++) {
    const ring = rings[r];
    const v = r / Math.max(1, ringCount - 1);
    for (let c = 0; c < radialSegs; c++) {
      const u = c / radialSegs;
      const theta = u * Math.PI * 2;
      let px: number;
      let pz: number;
      if (ring.shape) {
        [px, pz] = ring.shape(theta, ring.rx, ring.rz);
      } else {
        px = Math.sin(theta) * ring.rx;
        pz = Math.cos(theta) * ring.rz;
      }
      positions.push(ring.cx + px, ring.y, ring.cz + pz);
      uvs.push(u, v);
      pushWeights(ring.weights);
    }
  }

  for (let r = 0; r < ringCount - 1; r++) {
    for (let c = 0; c < radialSegs; c++) {
      const cNext = (c + 1) % radialSegs;
      const a = r * radialSegs + c;
      const b = r * radialSegs + cNext;
      const d = (r + 1) * radialSegs + c;
      const e = (r + 1) * radialSegs + cNext;
      indices.push(a, b, d);
      indices.push(b, e, d);
    }
  }

  if (capBottom) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.cx, first.y - 0.008, first.cz);
    uvs.push(0.5, 0);
    pushWeights(first.weights);
    for (let c = 0; c < radialSegs; c++) {
      const cNext = (c + 1) % radialSegs;
      indices.push(centerIdx, cNext, c);
    }
  }

  if (capTop) {
    const last = rings[ringCount - 1];
    const centerIdx = positions.length / 3;
    const baseRingStart = (ringCount - 1) * radialSegs;
    positions.push(last.cx, last.y + 0.006, last.cz);
    uvs.push(0.5, 1);
    pushWeights(last.weights);
    for (let c = 0; c < radialSegs; c++) {
      const cNext = (c + 1) % radialSegs;
      indices.push(centerIdx, baseRingStart + c, baseRingStart + cNext);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build seamless Trunk: Pelvis -> Waist -> Ribcage/Bust -> Clavicles/Shoulders -> Neck -> Sculpted Head */
function buildTrunkGeometry(cut: 'womens' | 'mens'): THREE.BufferGeometry {
  const isMens = cut === 'mens';
  const s = isMens ? 1.0 : 1.0;

  // Anatomical cross-section sculptors
  const hipShape = (th: number, rx: number, rz: number): [number, number] => {
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
    // Subtle gluteal curve in back (cosT < 0) & smooth anterior iliac contour
    const glute = cosT < 0 ? Math.pow(-cosT, 1.8) * (isMens ? 0.012 : 0.022) * (0.65 + 0.35 * Math.cos(th * 2)) : 0;
    const flatFront = cosT > 0 ? -Math.pow(cosT, 2) * 0.006 : 0;
    return [sinT * rx, cosT * (rz + glute + flatFront)];
  };

  const torsoShape = (bustAmt: number, backHollow: number) => (th: number, rx: number, rz: number): [number, number] => {
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
    // Subtle anatomical bust / pectoral contour + central sternum valley + spine furrow
    let frontMod = 0;
    if (cosT > 0) {
      const bilateral = Math.exp(-Math.pow((Math.abs(sinT) - 0.48) / 0.32, 2));
      frontMod = bilateral * bustAmt * Math.pow(cosT, 1.3);
    }
    let backMod = 0;
    if (cosT < 0) {
      const spineFurrow = Math.exp(-Math.pow(sinT / 0.22, 2)) * backHollow;
      backMod = -spineFurrow * Math.pow(-cosT, 1.5);
    }
    return [sinT * rx, cosT * rz + frontMod + backMod];
  };

  const headShape = (faceFactor: number, noseAmt: number, jawTaper: number) => (th: number, rx: number, rz: number): [number, number] => {
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
    // Sculpted human cranium/face (subtle nose bridge, tapered jaw, rounded occiput)
    const jaw = cosT > 0 ? 1 - jawTaper * Math.pow(cosT, 1.2) * (1 - Math.abs(sinT) * 0.4) : 1;
    const nose = cosT > 0.7 ? Math.exp(-Math.pow(sinT / 0.16, 2)) * noseAmt : 0;
    const backSkull = cosT < 0 ? 0.008 * faceFactor * Math.pow(-cosT, 1.5) : 0;
    return [sinT * rx * jaw, cosT * rz + nose - backSkull];
  };

  // Clavicle-aware weight helper for shoulder/trapezius region
  // Uses smooth spatial blend between chest(2) and leftClavicle(5)/rightClavicle(8)
  const rings: LoftRing[] = [
    // Pelvis floor & hips (y = 0.78 .. 0.96)
    { y: 0.77, cx: 0, cz: -0.005, rx: 0.085, rz: 0.068, weights: [[0, 1]] },
    { y: 0.82, cx: 0, cz: -0.004, rx: isMens ? 0.146 : 0.156, rz: isMens ? 0.098 : 0.104, shape: hipShape, weights: [[0, 1]] },
    { y: 0.88, cx: 0, cz: -0.002, rx: isMens ? 0.154 : 0.162, rz: isMens ? 0.102 : 0.106, shape: hipShape, weights: [[0, 0.95], [1, 0.05]] },
    { y: 0.94, cx: 0, cz: 0.000, rx: isMens ? 0.146 : 0.144, rz: isMens ? 0.098 : 0.094, shape: hipShape, weights: [[0, 0.72], [1, 0.28]] },
    // Sculpted Waist (y = 0.99 .. 1.08)
    { y: 1.00, cx: 0, cz: 0.004, rx: isMens ? 0.132 : 0.114, rz: isMens ? 0.094 : 0.082, shape: torsoShape(0, 0.008), weights: [[0, 0.35], [1, 0.65]] },
    { y: 1.05, cx: 0, cz: 0.006, rx: isMens ? 0.134 : 0.111, rz: isMens ? 0.096 : 0.083, shape: torsoShape(0, 0.010), weights: [[1, 0.80], [2, 0.20]] },
    { y: 1.11, cx: 0, cz: 0.006, rx: isMens ? 0.144 : 0.122, rz: isMens ? 0.102 : 0.090, shape: torsoShape(isMens ? 0.004 : 0.006, 0.010), weights: [[1, 0.45], [2, 0.55]] },
    // Ribcage & Bust / Pectorals (y = 1.17 .. 1.32)
    { y: 1.17, cx: 0, cz: 0.005, rx: isMens ? 0.156 : 0.136, rz: isMens ? 0.108 : 0.098, shape: torsoShape(isMens ? 0.008 : 0.016, 0.010), weights: [[1, 0.15], [2, 0.85]] },
    { y: 1.23, cx: 0, cz: 0.004, rx: isMens ? 0.168 : 0.145, rz: isMens ? 0.112 : 0.102, shape: torsoShape(isMens ? 0.012 : 0.022, 0.010), weights: [[2, 1]] },
    { y: 1.29, cx: 0, cz: 0.002, rx: isMens ? 0.178 : 0.150, rz: isMens ? 0.108 : 0.098, shape: torsoShape(isMens ? 0.010 : 0.012, 0.008), weights: [[2, 1]] },
    // Upper Shoulder & Clavicle Shelf (y = 1.34 .. 1.40) -> blends cleanly with left/right Clavicle!
    { y: 1.34, cx: 0, cz: -0.002, rx: isMens ? 0.184 : 0.154, rz: isMens ? 0.092 : 0.084, shape: torsoShape(0.004, 0.005), weights: [[2, 1]] },
    { y: 1.38, cx: 0, cz: -0.005, rx: isMens ? 0.138 : 0.116, rz: isMens ? 0.070 : 0.064, weights: [[2, 0.85], [3, 0.15]] },
    { y: 1.41, cx: 0, cz: -0.006, rx: isMens ? 0.068 : 0.056, rz: isMens ? 0.058 : 0.050, weights: [[2, 0.35], [3, 0.65]] },
    // Smooth Neck (y = 1.44 .. 1.50)
    { y: 1.44, cx: 0, cz: -0.004, rx: isMens ? 0.053 : 0.044, rz: isMens ? 0.052 : 0.044, weights: [[3, 0.90], [4, 0.10]] },
    { y: 1.48, cx: 0, cz: -0.001, rx: isMens ? 0.051 : 0.042, rz: isMens ? 0.051 : 0.043, weights: [[3, 0.55], [4, 0.45]] },
    // Sculpted Human Head: Jaw -> Cheekbones -> Nose/Brow -> Cranium -> Crown (y = 1.51 .. 1.71)
    { y: 1.51, cx: 0, cz: 0.012, rx: isMens ? 0.052 : 0.046, rz: isMens ? 0.062 : 0.058, shape: headShape(0.3, 0.004, 0.24), weights: [[3, 0.15], [4, 0.85]] },
    { y: 1.545, cx: 0, cz: 0.015, rx: isMens ? 0.066 : 0.060, rz: isMens ? 0.076 : 0.072, shape: headShape(0.6, 0.009, 0.16), weights: [[4, 1]] },
    { y: 1.585, cx: 0, cz: 0.013, rx: isMens ? 0.074 : 0.069, rz: isMens ? 0.086 : 0.082, shape: headShape(0.9, 0.016, 0.08), weights: [[4, 1]] },
    { y: 1.625, cx: 0, cz: 0.008, rx: isMens ? 0.077 : 0.073, rz: isMens ? 0.090 : 0.086, shape: headShape(1.0, 0.008, 0.04), weights: [[4, 1]] },
    { y: 1.665, cx: 0, cz: 0.002, rx: isMens ? 0.072 : 0.068, rz: isMens ? 0.084 : 0.080, shape: headShape(0.7, 0.0, 0.0), weights: [[4, 1]] },
    { y: 1.698, cx: 0, cz: -0.004, rx: isMens ? 0.050 : 0.048, rz: isMens ? 0.058 : 0.055, weights: [[4, 1]] },
    { y: 1.715, cx: 0, cz: -0.006, rx: 0.018 * s, rz: 0.020 * s, weights: [[4, 1]] },
  ];

  const geo = buildSkinnedLoft(rings, 48, true, true, 3);

  // Enhance upper shoulder / trapezius / collarbone vertices (y = 1.28..1.42) so they smoothly
  // deform with leftClavicle (5) and rightClavicle (8) when the user adjusts Shoulder Position!
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const sIdx = geo.getAttribute('skinIndex') as THREE.Uint16BufferAttribute;
  const sWgt = geo.getAttribute('skinWeight') as THREE.Float32BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    if (y >= 1.27 && y <= 1.425 && Math.abs(x) > 0.048) {
      const yFactor = 1 - Math.abs(y - 1.355) / 0.085;
      const xFactor = THREE.MathUtils.clamp((Math.abs(x) - 0.048) / 0.11, 0, 1);
      const clavWeight = THREE.MathUtils.clamp(yFactor * xFactor * 0.88, 0, 0.88);
      if (clavWeight > 0.02) {
        const clavBone = x >= 0 ? 5 : 8;
        const neckBlend = y > 1.38 ? (y - 1.38) / 0.05 * 0.25 : 0;
        const chestWeight = Math.max(0, 1 - clavWeight - neckBlend);
        sIdx.setXYZW(i, 2, clavBone, 3, 0);
        sWgt.setXYZW(i, chestWeight, clavWeight, neckBlend, 0);
      }
    }
  }
  sIdx.needsUpdate = true;
  sWgt.needsUpdate = true;
  return geo;
}

/** Build a continuous seamless skinned Arm (Deltoid -> Bicep -> Elbow -> Forearm -> Wrist -> Sculpted Hand) */
function buildArmGeometry(
  side: 1 | -1,
  cut: 'womens' | 'mens',
  shoulderPos: THREE.Vector3,
  upperLen: number,
  forearmLen: number,
): THREE.BufferGeometry {
  const isMens = cut === 'mens';
  const rScale = isMens ? 1.12 : 0.96;
  const clavBone = side === 1 ? 5 : 8;
  const upperBone = side === 1 ? 6 : 9;
  const foreBone = side === 1 ? 7 : 10;

  // Build in world bind pose coordinates (arm hanging straight down from shoulderPos)
  const sx = shoulderPos.x;
  const sy = shoulderPos.y;
  const sz = shoulderPos.z;
  const elbowY = sy - upperLen;
  const wristY = elbowY - forearmLen;

  const armShape = (flatZ: number, muscleBump: number) => (th: number, rx: number, rz: number): [number, number] => {
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
    return [sinT * rx * (1 + muscleBump * 0.1), cosT * rz * flatZ];
  };

  const rings: LoftRing[] = [
    // Smooth shoulder cap tucked slightly inward toward torso so it blends seamlessly with clavicle!
    { y: sy + 0.046, cx: sx - side * 0.032, cz: sz, rx: 0.036 * rScale, rz: 0.038 * rScale, weights: [[clavBone, 0.92], [upperBone, 0.08]] },
    { y: sy + 0.022, cx: sx - side * 0.015, cz: sz, rx: 0.052 * rScale, rz: 0.050 * rScale, weights: [[clavBone, 0.65], [upperBone, 0.35]] },
    { y: sy - 0.010, cx: sx - side * 0.002, cz: sz, rx: 0.052 * rScale, rz: 0.050 * rScale, weights: [[clavBone, 0.32], [upperBone, 0.68]] },
    // Upper arm (Deltoid -> Bicep/Tricep -> Distal humerus)
    { y: sy - upperLen * 0.22, cx: sx, cz: sz, rx: 0.046 * rScale, rz: 0.047 * rScale, shape: armShape(1.04, 0.4), weights: [[upperBone, 1]] },
    { y: sy - upperLen * 0.50, cx: sx, cz: sz + 0.002, rx: 0.043 * rScale, rz: 0.046 * rScale, shape: armShape(1.06, 0.5), weights: [[upperBone, 1]] },
    { y: sy - upperLen * 0.78, cx: sx, cz: sz, rx: 0.038 * rScale, rz: 0.040 * rScale, weights: [[upperBone, 0.92], [foreBone, 0.08]] },
    // Smooth continuous Elbow transition (ZERO ball seam!)
    { y: elbowY + 0.022, cx: sx, cz: sz - 0.002, rx: 0.036 * rScale, rz: 0.038 * rScale, weights: [[upperBone, 0.72], [foreBone, 0.28]] },
    { y: elbowY, cx: sx, cz: sz - 0.004, rx: 0.035 * rScale, rz: 0.037 * rScale, weights: [[upperBone, 0.50], [foreBone, 0.50]] },
    { y: elbowY - 0.024, cx: sx, cz: sz - 0.001, rx: 0.037 * rScale, rz: 0.038 * rScale, weights: [[upperBone, 0.22], [foreBone, 0.78]] },
    // Forearm (Brachioradialis fullness tapering gracefully to slim wrist)
    { y: elbowY - forearmLen * 0.28, cx: sx, cz: sz + 0.002, rx: 0.037 * rScale, rz: 0.036 * rScale, weights: [[foreBone, 1]] },
    { y: elbowY - forearmLen * 0.62, cx: sx, cz: sz + 0.001, rx: 0.030 * rScale, rz: 0.028 * rScale, weights: [[foreBone, 1]] },
    { y: wristY + 0.012, cx: sx, cz: sz, rx: 0.024 * rScale, rz: 0.021 * rScale, weights: [[foreBone, 1]] },
    { y: wristY, cx: sx, cz: sz, rx: 0.023 * rScale, rz: 0.019 * rScale, weights: [[foreBone, 1]] },
    // Sculpted relaxed artist hand (mitten/blade silhouette smoothly continuing from wrist!)
    { y: wristY - 0.045, cx: sx, cz: sz + 0.006, rx: 0.019 * rScale, rz: 0.038 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.095, cx: sx - side * 0.004, cz: sz + 0.009, rx: 0.015 * rScale, rz: 0.036 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.145, cx: sx - side * 0.008, cz: sz + 0.006, rx: 0.011 * rScale, rz: 0.026 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.168, cx: sx - side * 0.009, cz: sz + 0.004, rx: 0.007 * rScale, rz: 0.014 * rScale, weights: [[foreBone, 1]] },
  ];

  return buildSkinnedLoft(rings, 28, true, true, 2);
}

/** Build a continuous seamless skinned Leg (Hip -> Thigh -> Knee -> Calf -> Ankle -> Sculpted Foot) */
function buildLegGeometry(
  side: 1 | -1,
  cut: 'womens' | 'mens',
  hipX: number,
  hipY: number,
  thighLen: number,
  shinLen: number,
): THREE.BufferGeometry {
  const isMens = cut === 'mens';
  const rScale = isMens ? 1.04 : 1.0;
  const thighBone = side === 1 ? 11 : 13;
  const shinBone = side === 1 ? 12 : 14;

  const kneeY = hipY - thighLen;
  const ankleY = kneeY - shinLen;

  const rings: LoftRing[] = [
    // Seamless hip socket blend into pelvis (0)
    { y: hipY + 0.045, cx: hipX - side * 0.012, cz: 0, rx: 0.074 * rScale, rz: 0.076 * rScale, weights: [[0, 0.85], [thighBone, 0.15]] },
    { y: hipY, cx: hipX, cz: 0, rx: 0.076 * rScale, rz: 0.078 * rScale, weights: [[0, 0.45], [thighBone, 0.55]] },
    // Sculpted Thigh (Quadriceps front curve + hamstring taper)
    { y: hipY - thighLen * 0.25, cx: hipX, cz: 0.004, rx: 0.072 * rScale, rz: 0.076 * rScale, weights: [[thighBone, 1]] },
    { y: hipY - thighLen * 0.55, cx: hipX, cz: 0.003, rx: 0.062 * rScale, rz: 0.066 * rScale, weights: [[thighBone, 1]] },
    { y: hipY - thighLen * 0.82, cx: hipX, cz: 0.002, rx: 0.052 * rScale, rz: 0.055 * rScale, weights: [[thighBone, 0.90], [shinBone, 0.10]] },
    // Smooth Knee (patella front contour, zero ball seam!)
    { y: kneeY + 0.025, cx: hipX, cz: 0.006, rx: 0.048 * rScale, rz: 0.050 * rScale, weights: [[thighBone, 0.72], [shinBone, 0.28]] },
    { y: kneeY, cx: hipX, cz: 0.004, rx: 0.046 * rScale, rz: 0.049 * rScale, weights: [[thighBone, 0.48], [shinBone, 0.52]] },
    { y: kneeY - 0.032, cx: hipX, cz: -0.002, rx: 0.045 * rScale, rz: 0.047 * rScale, weights: [[thighBone, 0.18], [shinBone, 0.82]] },
    // Sculpted Calf (gastrocnemius swell) -> Slender Ankle
    { y: kneeY - shinLen * 0.28, cx: hipX, cz: -0.010, rx: 0.050 * rScale, rz: 0.056 * rScale, weights: [[shinBone, 1]] },
    { y: kneeY - shinLen * 0.56, cx: hipX, cz: -0.006, rx: 0.041 * rScale, rz: 0.045 * rScale, weights: [[shinBone, 1]] },
    { y: ankleY + 0.035, cx: hipX, cz: -0.002, rx: 0.032 * rScale, rz: 0.034 * rScale, weights: [[shinBone, 1]] },
    { y: ankleY, cx: hipX, cz: 0.004, rx: 0.032 * rScale, rz: 0.038 * rScale, weights: [[shinBone, 1]] },
    // Sculpted Foot resting cleanly on plinth y = 0
    { y: 0.034, cx: hipX, cz: 0.040, rx: 0.037 * rScale, rz: 0.088, weights: [[shinBone, 1]] },
    { y: 0.008, cx: hipX, cz: 0.046, rx: 0.038 * rScale, rz: 0.094, weights: [[shinBone, 1]] },
  ];

  return buildSkinnedLoft(rings, 28, true, true, 2);
}

export function createSculptedHuman(
  cut: 'womens' | 'mens',
  material: THREE.Material,
  upperArmLen: number,
  forearmLen: number,
  thighLen: number,
  shinLen: number,
): SculptedHumanParts {
  const isMens = cut === 'mens';
  const baseShoulderX = isMens ? 0.198 : 0.168;
  const baseShoulderY = isMens ? 1.368 : 1.352;
  const hipX = 0.092;
  const hipY = 0.86;

  // Build Skeleton bone hierarchy in exact neutral bind pose
  const pelvis = new THREE.Bone();
  pelvis.position.set(0, 0.89, 0);

  const spine = new THREE.Bone();
  spine.position.set(0, 0.12, 0); // world y = 1.01
  pelvis.add(spine);

  const chest = new THREE.Bone();
  chest.position.set(0, 0.24, 0); // world y = 1.25
  spine.add(chest);

  const neck = new THREE.Bone();
  neck.position.set(0, 0.15, -0.005); // world y = 1.40
  chest.add(neck);

  const head = new THREE.Bone();
  head.position.set(0, 0.12, 0.008); // world y = 1.52
  neck.add(head);

  // Left Arm chain (clavicle -> upperArm -> forearm)
  const leftClavicle = new THREE.Bone();
  leftClavicle.position.set(baseShoulderX, baseShoulderY - 1.25, -0.006);
  chest.add(leftClavicle);

  const leftUpperArm = new THREE.Bone();
  leftUpperArm.position.set(0, 0, 0);
  leftClavicle.add(leftUpperArm);

  const leftForearm = new THREE.Bone();
  leftForearm.position.set(0, -upperArmLen, 0);
  leftUpperArm.add(leftForearm);

  // Right Arm chain
  const rightClavicle = new THREE.Bone();
  rightClavicle.position.set(-baseShoulderX, baseShoulderY - 1.25, -0.006);
  chest.add(rightClavicle);

  const rightUpperArm = new THREE.Bone();
  rightUpperArm.position.set(0, 0, 0);
  rightClavicle.add(rightUpperArm);

  const rightForearm = new THREE.Bone();
  rightForearm.position.set(0, -upperArmLen, 0);
  rightUpperArm.add(rightForearm);

  // Left Leg chain
  const leftThigh = new THREE.Bone();
  leftThigh.position.set(hipX, hipY - 0.89, 0);
  pelvis.add(leftThigh);

  const leftShin = new THREE.Bone();
  leftShin.position.set(0, -thighLen, 0);
  leftThigh.add(leftShin);

  // Right Leg chain
  const rightThigh = new THREE.Bone();
  rightThigh.position.set(-hipX, hipY - 0.89, 0);
  pelvis.add(rightThigh);

  const rightShin = new THREE.Bone();
  rightShin.position.set(0, -thighLen, 0);
  rightThigh.add(rightShin);

  const boneList: THREE.Bone[] = [
    pelvis,        // 0
    spine,         // 1
    chest,         // 2
    neck,          // 3
    head,          // 4
    leftClavicle,  // 5
    leftUpperArm,  // 6
    leftForearm,   // 7
    rightClavicle, // 8
    rightUpperArm, // 9
    rightForearm,  // 10
    leftThigh,     // 11
    leftShin,      // 12
    rightThigh,    // 13
    rightShin,     // 14
  ];

  // Ensure world matrices reflect bind pose before computing boneInverses!
  pelvis.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneList);

  const leftShoulderBind = new THREE.Vector3(baseShoulderX, baseShoulderY, -0.006);
  const rightShoulderBind = new THREE.Vector3(-baseShoulderX, baseShoulderY, -0.006);

  const trunkGeo = buildTrunkGeometry(cut);
  const leftArmGeo = buildArmGeometry(1, cut, leftShoulderBind, upperArmLen, forearmLen);
  const rightArmGeo = buildArmGeometry(-1, cut, rightShoulderBind, upperArmLen, forearmLen);
  const leftLegGeo = buildLegGeometry(1, cut, hipX, hipY, thighLen, shinLen);
  const rightLegGeo = buildLegGeometry(-1, cut, -hipX, hipY, thighLen, shinLen);

  const makeSkinned = (geo: THREE.BufferGeometry) => {
    const mesh = new THREE.SkinnedMesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.bind(skeleton);
    return mesh;
  };

  const trunkMesh = makeSkinned(trunkGeo);
  trunkMesh.add(pelvis); // root bone attached to trunk mesh

  const leftArmMesh = makeSkinned(leftArmGeo);
  const rightArmMesh = makeSkinned(rightArmGeo);
  const leftLegMesh = makeSkinned(leftLegGeo);
  const rightLegMesh = makeSkinned(rightLegGeo);

  return {
    trunkMesh,
    leftArmMesh,
    rightArmMesh,
    leftLegMesh,
    rightLegMesh,
    skeleton,
    bones: {
      pelvis,
      spine,
      chest,
      neck,
      head,
      leftClavicle,
      leftUpperArm,
      leftForearm,
      rightClavicle,
      rightUpperArm,
      rightForearm,
      leftThigh,
      leftShin,
      rightThigh,
      rightShin,
    },
  };
}
