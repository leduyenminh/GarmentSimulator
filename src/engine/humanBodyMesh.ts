import * as THREE from 'three';
import { BodyPartId, CollisionProxyPart } from './bodyCollider';

/**
 * Builds a smooth, continuous, anatomically sculpted SkinnedMesh human figure
 * (no BJD ball joints or disconnected primitive cylinders), plus an exact-surface
 * collision proxy and analytical surface samplers sharing the exact same loft rings.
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
  collisionProxy: CollisionProxyPart[];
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
  const ascending = rings[ringCount - 1].y >= rings[0].y;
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
      // Ensure consistent outward-facing CCW triangle winding for both ascending & descending lofts!
      if (ascending) {
        indices.push(a, b, d);
        indices.push(b, e, d);
      } else {
        indices.push(a, d, b);
        indices.push(b, d, e);
      }
    }
  }

  if (capBottom) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.cx, first.y + (ascending ? -0.008 : 0.008), first.cz);
    uvs.push(0.5, 0);
    pushWeights(first.weights);
    for (let c = 0; c < radialSegs; c++) {
      const cNext = (c + 1) % radialSegs;
      if (ascending) indices.push(centerIdx, cNext, c);
      else indices.push(centerIdx, c, cNext);
    }
  }

  if (capTop) {
    const last = rings[ringCount - 1];
    const centerIdx = positions.length / 3;
    const baseRingStart = (ringCount - 1) * radialSegs;
    positions.push(last.cx, last.y + (ascending ? 0.006 : -0.006), last.cz);
    uvs.push(0.5, 1);
    pushWeights(last.weights);
    for (let c = 0; c < radialSegs; c++) {
      const cNext = (c + 1) % radialSegs;
      if (ascending) indices.push(centerIdx, baseRingStart + c, baseRingStart + cNext);
      else indices.push(centerIdx, baseRingStart + cNext, baseRingStart + c);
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

function getTrunkControlRings(cut: 'womens' | 'mens', includeHead = true): LoftRing[] {
  const isMens = cut === 'mens';

  const hipShape = (th: number, rx: number, rz: number): [number, number] => {
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
    const glute = cosT < 0 ? Math.pow(-cosT, 1.8) * (isMens ? 0.012 : 0.022) * (0.65 + 0.35 * Math.cos(th * 2)) : 0;
    const flatFront = cosT > 0 ? -Math.pow(cosT, 2) * 0.006 : 0;
    return [sinT * rx, cosT * (rz + glute + flatFront)];
  };

  const torsoShape = (bustAmt: number, backHollow: number) => (th: number, rx: number, rz: number): [number, number] => {
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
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
    const jaw = cosT > 0 ? 1 - jawTaper * Math.pow(cosT, 1.2) * (1 - Math.abs(sinT) * 0.4) : 1;
    const nose = cosT > 0.7 ? Math.exp(-Math.pow(sinT / 0.16, 2)) * noseAmt : 0;
    const backSkull = cosT < 0 ? 0.008 * faceFactor * Math.pow(-cosT, 1.5) : 0;
    return [sinT * rx * jaw, cosT * rz + nose - backSkull];
  };

  const trunkRings: LoftRing[] = [
    // Pelvis floor & hips (y = 0.77 .. 0.94)
    { y: 0.77, cx: 0, cz: -0.005, rx: 0.085, rz: 0.068, weights: [[0, 1]] },
    { y: 0.82, cx: 0, cz: -0.004, rx: isMens ? 0.146 : 0.156, rz: isMens ? 0.098 : 0.104, shape: hipShape, weights: [[0, 1]] },
    { y: 0.88, cx: 0, cz: -0.002, rx: isMens ? 0.154 : 0.162, rz: isMens ? 0.102 : 0.106, shape: hipShape, weights: [[0, 0.95], [1, 0.05]] },
    { y: 0.94, cx: 0, cz: 0.000, rx: isMens ? 0.146 : 0.144, rz: isMens ? 0.098 : 0.094, shape: hipShape, weights: [[0, 0.72], [1, 0.28]] },
    // Sculpted Waist (y = 1.00 .. 1.11)
    { y: 1.00, cx: 0, cz: 0.004, rx: isMens ? 0.132 : 0.114, rz: isMens ? 0.094 : 0.082, shape: torsoShape(0, 0.008), weights: [[0, 0.35], [1, 0.65]] },
    { y: 1.05, cx: 0, cz: 0.006, rx: isMens ? 0.134 : 0.111, rz: isMens ? 0.096 : 0.083, shape: torsoShape(0, 0.010), weights: [[1, 0.80], [2, 0.20]] },
    { y: 1.11, cx: 0, cz: 0.006, rx: isMens ? 0.144 : 0.122, rz: isMens ? 0.102 : 0.090, shape: torsoShape(isMens ? 0.004 : 0.006, 0.010), weights: [[1, 0.45], [2, 0.55]] },
    // Ribcage & Bust / Pectorals (y = 1.17 .. 1.29)
    { y: 1.17, cx: 0, cz: 0.005, rx: isMens ? 0.156 : 0.136, rz: isMens ? 0.108 : 0.098, shape: torsoShape(isMens ? 0.008 : 0.016, 0.010), weights: [[1, 0.15], [2, 0.85]] },
    { y: 1.23, cx: 0, cz: 0.004, rx: isMens ? 0.168 : 0.145, rz: isMens ? 0.112 : 0.102, shape: torsoShape(isMens ? 0.012 : 0.022, 0.010), weights: [[2, 1]] },
    { y: 1.29, cx: 0, cz: 0.002, rx: isMens ? 0.178 : 0.150, rz: isMens ? 0.108 : 0.098, shape: torsoShape(isMens ? 0.010 : 0.012, 0.008), weights: [[2, 1]] },
    // Upper Shoulder & Clavicle Shelf (y = 1.34 .. 1.41)
    { y: 1.34, cx: 0, cz: -0.002, rx: isMens ? 0.184 : 0.154, rz: isMens ? 0.092 : 0.084, shape: torsoShape(0.004, 0.005), weights: [[2, 1]] },
    { y: 1.38, cx: 0, cz: -0.005, rx: isMens ? 0.138 : 0.116, rz: isMens ? 0.070 : 0.064, weights: [[2, 0.85], [3, 0.15]] },
    { y: 1.41, cx: 0, cz: -0.006, rx: isMens ? 0.068 : 0.056, rz: isMens ? 0.058 : 0.050, weights: [[2, 0.35], [3, 0.65]] },
    // Smooth Neck (y = 1.44 .. 1.48)
    { y: 1.44, cx: 0, cz: -0.004, rx: isMens ? 0.053 : 0.044, rz: isMens ? 0.052 : 0.044, weights: [[3, 0.90], [4, 0.10]] },
    { y: 1.48, cx: 0, cz: -0.001, rx: isMens ? 0.051 : 0.042, rz: isMens ? 0.051 : 0.043, weights: [[3, 0.55], [4, 0.45]] },
  ];

  if (!includeHead) return trunkRings;

  return [
    ...trunkRings,
    { y: 1.51, cx: 0, cz: 0.012, rx: isMens ? 0.052 : 0.046, rz: isMens ? 0.062 : 0.058, shape: headShape(0.3, 0.004, 0.24), weights: [[3, 0.15], [4, 0.85]] },
    { y: 1.545, cx: 0, cz: 0.015, rx: isMens ? 0.066 : 0.060, rz: isMens ? 0.076 : 0.072, shape: headShape(0.6, 0.009, 0.16), weights: [[4, 1]] },
    { y: 1.585, cx: 0, cz: 0.013, rx: isMens ? 0.074 : 0.069, rz: isMens ? 0.086 : 0.082, shape: headShape(0.9, 0.016, 0.08), weights: [[4, 1]] },
    { y: 1.625, cx: 0, cz: 0.008, rx: isMens ? 0.077 : 0.073, rz: isMens ? 0.090 : 0.086, shape: headShape(1.0, 0.008, 0.04), weights: [[4, 1]] },
    { y: 1.665, cx: 0, cz: 0.002, rx: isMens ? 0.072 : 0.068, rz: isMens ? 0.084 : 0.080, shape: headShape(0.7, 0.0, 0.0), weights: [[4, 1]] },
    { y: 1.698, cx: 0, cz: -0.004, rx: isMens ? 0.050 : 0.048, rz: isMens ? 0.058 : 0.055, weights: [[4, 1]] },
    { y: 1.715, cx: 0, cz: -0.006, rx: 0.018, rz: 0.020, weights: [[4, 1]] },
  ];
}

function applyClavicleWeights(geo: THREE.BufferGeometry) {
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
        const neckBlend = y > 1.38 ? ((y - 1.38) / 0.05) * 0.25 : 0;
        const chestWeight = Math.max(0, 1 - clavWeight - neckBlend);
        sIdx.setXYZW(i, 2, clavBone, 3, 0);
        sWgt.setXYZW(i, chestWeight, clavWeight, neckBlend, 0);
      }
    }
  }
  sIdx.needsUpdate = true;
  sWgt.needsUpdate = true;
}

function getArmControlRings(
  side: 1 | -1,
  cut: 'womens' | 'mens',
  shoulderPos: THREE.Vector3,
  upperLen: number,
  forearmLen: number,
): LoftRing[] {
  const isMens = cut === 'mens';
  const rScale = isMens ? 1.12 : 0.96;
  const clavBone = side === 1 ? 5 : 8;
  const upperBone = side === 1 ? 6 : 9;
  const foreBone = side === 1 ? 7 : 10;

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

  return [
    { y: sy + 0.046, cx: sx - side * 0.032, cz: sz, rx: 0.036 * rScale, rz: 0.038 * rScale, weights: [[clavBone, 0.92], [upperBone, 0.08]] },
    { y: sy + 0.022, cx: sx - side * 0.015, cz: sz, rx: 0.052 * rScale, rz: 0.050 * rScale, weights: [[clavBone, 0.65], [upperBone, 0.35]] },
    { y: sy - 0.010, cx: sx - side * 0.002, cz: sz, rx: 0.052 * rScale, rz: 0.050 * rScale, weights: [[clavBone, 0.32], [upperBone, 0.68]] },
    { y: sy - upperLen * 0.22, cx: sx, cz: sz, rx: 0.046 * rScale, rz: 0.047 * rScale, shape: armShape(1.04, 0.4), weights: [[upperBone, 1]] },
    { y: sy - upperLen * 0.50, cx: sx, cz: sz + 0.002, rx: 0.043 * rScale, rz: 0.046 * rScale, shape: armShape(1.06, 0.5), weights: [[upperBone, 1]] },
    { y: sy - upperLen * 0.78, cx: sx, cz: sz, rx: 0.038 * rScale, rz: 0.040 * rScale, weights: [[upperBone, 0.92], [foreBone, 0.08]] },
    { y: elbowY + 0.022, cx: sx, cz: sz - 0.002, rx: 0.036 * rScale, rz: 0.038 * rScale, weights: [[upperBone, 0.72], [foreBone, 0.28]] },
    { y: elbowY, cx: sx, cz: sz - 0.004, rx: 0.035 * rScale, rz: 0.037 * rScale, weights: [[upperBone, 0.50], [foreBone, 0.50]] },
    { y: elbowY - 0.024, cx: sx, cz: sz - 0.001, rx: 0.037 * rScale, rz: 0.038 * rScale, weights: [[upperBone, 0.22], [foreBone, 0.78]] },
    { y: elbowY - forearmLen * 0.28, cx: sx, cz: sz + 0.002, rx: 0.037 * rScale, rz: 0.036 * rScale, weights: [[foreBone, 1]] },
    { y: elbowY - forearmLen * 0.62, cx: sx, cz: sz + 0.001, rx: 0.030 * rScale, rz: 0.028 * rScale, weights: [[foreBone, 1]] },
    { y: wristY + 0.012, cx: sx, cz: sz, rx: 0.024 * rScale, rz: 0.021 * rScale, weights: [[foreBone, 1]] },
    { y: wristY, cx: sx, cz: sz, rx: 0.023 * rScale, rz: 0.019 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.045, cx: sx, cz: sz + 0.006, rx: 0.019 * rScale, rz: 0.038 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.095, cx: sx - side * 0.004, cz: sz + 0.009, rx: 0.015 * rScale, rz: 0.036 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.145, cx: sx - side * 0.008, cz: sz + 0.006, rx: 0.011 * rScale, rz: 0.026 * rScale, weights: [[foreBone, 1]] },
    { y: wristY - 0.168, cx: sx - side * 0.009, cz: sz + 0.004, rx: 0.007 * rScale, rz: 0.014 * rScale, weights: [[foreBone, 1]] },
  ];
}

function getLegControlRings(
  side: 1 | -1,
  cut: 'womens' | 'mens',
  hipX: number,
  hipY: number,
  thighLen: number,
  shinLen: number,
): LoftRing[] {
  const isMens = cut === 'mens';
  const rScale = isMens ? 1.04 : 1.0;
  const thighBone = side === 1 ? 11 : 13;
  const shinBone = side === 1 ? 12 : 14;

  const kneeY = hipY - thighLen;
  const ankleY = kneeY - shinLen;

  return [
    { y: hipY + 0.045, cx: hipX - side * 0.012, cz: 0, rx: 0.074 * rScale, rz: 0.076 * rScale, weights: [[0, 0.85], [thighBone, 0.15]] },
    { y: hipY, cx: hipX, cz: 0, rx: 0.076 * rScale, rz: 0.078 * rScale, weights: [[0, 0.45], [thighBone, 0.55]] },
    { y: hipY - thighLen * 0.25, cx: hipX, cz: 0.004, rx: 0.072 * rScale, rz: 0.076 * rScale, weights: [[thighBone, 1]] },
    { y: hipY - thighLen * 0.55, cx: hipX, cz: 0.003, rx: 0.062 * rScale, rz: 0.066 * rScale, weights: [[thighBone, 1]] },
    { y: hipY - thighLen * 0.82, cx: hipX, cz: 0.002, rx: 0.052 * rScale, rz: 0.055 * rScale, weights: [[thighBone, 0.90], [shinBone, 0.10]] },
    { y: kneeY + 0.025, cx: hipX, cz: 0.006, rx: 0.048 * rScale, rz: 0.050 * rScale, weights: [[thighBone, 0.72], [shinBone, 0.28]] },
    { y: kneeY, cx: hipX, cz: 0.004, rx: 0.046 * rScale, rz: 0.049 * rScale, weights: [[thighBone, 0.48], [shinBone, 0.52]] },
    { y: kneeY - 0.032, cx: hipX, cz: -0.002, rx: 0.045 * rScale, rz: 0.047 * rScale, weights: [[thighBone, 0.18], [shinBone, 0.82]] },
    { y: kneeY - shinLen * 0.28, cx: hipX, cz: -0.010, rx: 0.050 * rScale, rz: 0.056 * rScale, weights: [[shinBone, 1]] },
    { y: kneeY - shinLen * 0.56, cx: hipX, cz: -0.006, rx: 0.041 * rScale, rz: 0.045 * rScale, weights: [[shinBone, 1]] },
    { y: ankleY + 0.035, cx: hipX, cz: -0.002, rx: 0.032 * rScale, rz: 0.034 * rScale, weights: [[shinBone, 1]] },
    { y: ankleY, cx: hipX, cz: 0.004, rx: 0.032 * rScale, rz: 0.038 * rScale, weights: [[shinBone, 1]] },
    { y: 0.034, cx: hipX, cz: 0.040, rx: 0.037 * rScale, rz: 0.088, weights: [[shinBone, 1]] },
    { y: 0.008, cx: hipX, cz: 0.046, rx: 0.038 * rScale, rz: 0.094, weights: [[shinBone, 1]] },
  ];
}

// ============================================================================
// Exact Anatomical Surface Samplers (Shared Single Source of Truth for Garments!)
// ============================================================================

const cachedTrunkRings: Record<'womens' | 'mens', LoftRing[]> = {
  womens: upsampleRings(getTrunkControlRings('womens', false), 3),
  mens: upsampleRings(getTrunkControlRings('mens', false), 3),
};

export interface BodySurfaceSample {
  x: number;
  y: number;
  z: number;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  nx: number;
  nz: number;
}

/**
 * Sample the EXACT bind-pose skin surface of the trunk at height y and angle theta
 * (theta = 0 is front +Z, +PI/2 is left +X, PI is back -Z).
 */
export function sampleTrunkSurface(
  cut: 'womens' | 'mens',
  y: number,
  theta: number,
): BodySurfaceSample {
  const rings = cachedTrunkRings[cut];
  const clampedY = THREE.MathUtils.clamp(y, rings[0].y, rings[rings.length - 1].y);

  let idx = 0;
  for (let i = 0; i < rings.length - 1; i++) {
    if (clampedY >= rings[i].y && clampedY <= rings[i + 1].y) {
      idx = i;
      break;
    }
    if (clampedY > rings[i + 1].y) idx = i;
  }
  const r0 = rings[idx];
  const r1 = rings[Math.min(rings.length - 1, idx + 1)];
  const span = Math.max(1e-6, r1.y - r0.y);
  const t = THREE.MathUtils.clamp((clampedY - r0.y) / span, 0, 1);

  const evalRing = (r: LoftRing, th: number): [number, number] =>
    r.shape ? r.shape(th, r.rx, r.rz) : [Math.sin(th) * r.rx, Math.cos(th) * r.rz];

  const [px0, pz0] = evalRing(r0, theta);
  const [px1, pz1] = evalRing(r1, theta);

  const cx = r0.cx + (r1.cx - r0.cx) * t;
  const cz = r0.cz + (r1.cz - r0.cz) * t;
  const rx = r0.rx + (r1.rx - r0.rx) * t;
  const rz = r0.rz + (r1.rz - r0.rz) * t;
  const px = px0 + (px1 - px0) * t;
  const pz = pz0 + (pz1 - pz0) * t;

  // Compute exact outward horizontal tangent normal by small angular delta
  const eps = 0.025;
  const [mx0, mz0] = evalRing(r0, theta - eps);
  const [mx1, mz1] = evalRing(r1, theta - eps);
  const [qx0, qz0] = evalRing(r0, theta + eps);
  const [qx1, qz1] = evalRing(r1, theta + eps);
  const tx = qx0 + (qx1 - qx0) * t - (mx0 + (mx1 - mx0) * t);
  const tz = qz0 + (qz1 - qz0) * t - (mz0 + (mz1 - mz0) * t);
  // Outward perpendicular to tangent (theta increases from +Z toward +X -> outward is (-tz, tx))
  let nx = -tz;
  let nz = tx;
  const nl = Math.hypot(nx, nz);
  if (nl > 1e-6) {
    nx /= nl;
    nz /= nl;
  } else {
    nx = Math.sin(theta);
    nz = Math.cos(theta);
  }

  return { x: cx + px, y: clampedY, z: cz + pz, cx, cz, rx, rz, nx, nz };
}

/**
 * Exact anatomical shoulder ridge height Y from side-of-neck (|x| ~ 0.048)
 * smoothly sloping across the trapezius & clavicle to the deltoid cap (|x| ~ shoulderHalfWidth).
 */
export function sampleShoulderRidgeY(cut: 'womens' | 'mens', absX: number): number {
  const isMens = cut === 'mens';
  const neckX = isMens ? 0.056 : 0.048;
  const neckY = 1.416;
  const shoulderX = isMens ? 0.198 : 0.168;
  const shoulderTopY = isMens ? 1.404 : 1.388;
  const t = THREE.MathUtils.clamp((absX - neckX) / Math.max(0.05, shoulderX - neckX), 0, 1);
  // Natural anatomical trapezius curve: steep drop right beside neck, gentler slope across clavicle to acromion
  const curve = 1 - Math.pow(1 - t, 1.45);
  return THREE.MathUtils.lerp(neckY, shoulderTopY, curve);
}

/** Exact bind-pose anatomical arm cross-section radius at distance d from shoulder */
export function sampleArmRadius(
  cut: 'womens' | 'mens',
  dist: number,
  upperLen = 0.285,
  forearmLen = 0.255,
): number {
  const rScale = cut === 'mens' ? 1.12 : 0.96;
  if (dist <= upperLen) {
    const t = THREE.MathUtils.clamp(dist / Math.max(0.01, upperLen), 0, 1);
    const r = t < 0.25
      ? THREE.MathUtils.lerp(0.051, 0.046, t / 0.25)
      : THREE.MathUtils.lerp(0.046, 0.036, (t - 0.25) / 0.75);
    return r * rScale;
  }
  const ft = THREE.MathUtils.clamp((dist - upperLen) / Math.max(0.01, forearmLen), 0, 1);
  const r = ft < 0.3
    ? THREE.MathUtils.lerp(0.036, 0.037, ft / 0.3)
    : THREE.MathUtils.lerp(0.037, 0.022, (ft - 0.3) / 0.7);
  return r * rScale;
}

/** Exact bind-pose anatomical leg radius at world height y */
export function sampleLegRadius(
  cut: 'womens' | 'mens',
  y: number,
  hipY = 0.86,
  thighLen = 0.40,
  shinLen = 0.39,
): number {
  const rScale = cut === 'mens' ? 1.04 : 1.0;
  const kneeY = hipY - thighLen;
  const ankleY = kneeY - shinLen;
  if (y >= kneeY) {
    const t = THREE.MathUtils.clamp((hipY - y) / Math.max(0.01, thighLen), 0, 1);
    return THREE.MathUtils.lerp(0.076, 0.048, Math.pow(t, 0.85)) * rScale;
  }
  const t = THREE.MathUtils.clamp((kneeY - y) / Math.max(0.01, shinLen), 0, 1);
  // Subtle gastrocnemius calf swell around t=0.28 tapering to slender ankle
  const calfSwell = Math.exp(-Math.pow((t - 0.28) / 0.22, 2)) * 0.008;
  return (THREE.MathUtils.lerp(0.048, 0.033, t) + calfSwell) * rScale;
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
  spine.position.set(0, 0.12, 0);
  pelvis.add(spine);

  const chest = new THREE.Bone();
  chest.position.set(0, 0.24, 0);
  spine.add(chest);

  const neck = new THREE.Bone();
  neck.position.set(0, 0.15, -0.005);
  chest.add(neck);

  const head = new THREE.Bone();
  head.position.set(0, 0.12, 0.008);
  neck.add(head);

  const leftClavicle = new THREE.Bone();
  leftClavicle.position.set(baseShoulderX, baseShoulderY - 1.25, -0.006);
  chest.add(leftClavicle);

  const leftUpperArm = new THREE.Bone();
  leftUpperArm.position.set(0, 0, 0);
  leftClavicle.add(leftUpperArm);

  const leftForearm = new THREE.Bone();
  leftForearm.position.set(0, -upperArmLen, 0);
  leftUpperArm.add(leftForearm);

  const rightClavicle = new THREE.Bone();
  rightClavicle.position.set(-baseShoulderX, baseShoulderY - 1.25, -0.006);
  chest.add(rightClavicle);

  const rightUpperArm = new THREE.Bone();
  rightUpperArm.position.set(0, 0, 0);
  rightClavicle.add(rightUpperArm);

  const rightForearm = new THREE.Bone();
  rightForearm.position.set(0, -upperArmLen, 0);
  rightUpperArm.add(rightForearm);

  const leftThigh = new THREE.Bone();
  leftThigh.position.set(hipX, hipY - 0.89, 0);
  pelvis.add(leftThigh);

  const leftShin = new THREE.Bone();
  leftShin.position.set(0, -thighLen, 0);
  leftThigh.add(leftShin);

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

  pelvis.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneList);

  const leftShoulderBind = new THREE.Vector3(baseShoulderX, baseShoulderY, -0.006);
  const rightShoulderBind = new THREE.Vector3(-baseShoulderX, baseShoulderY, -0.006);

  const trunkRingsFull = getTrunkControlRings(cut, true);
  const trunkRingsBody = getTrunkControlRings(cut, false);
  const leftArmRings = getArmControlRings(1, cut, leftShoulderBind, upperArmLen, forearmLen);
  const rightArmRings = getArmControlRings(-1, cut, rightShoulderBind, upperArmLen, forearmLen);
  const leftLegRings = getLegControlRings(1, cut, hipX, hipY, thighLen, shinLen);
  const rightLegRings = getLegControlRings(-1, cut, -hipX, hipY, thighLen, shinLen);

  // High-res visual meshes
  const trunkGeo = buildSkinnedLoft(trunkRingsFull, 48, true, true, 3);
  applyClavicleWeights(trunkGeo);
  const leftArmGeo = buildSkinnedLoft(leftArmRings, 28, true, true, 2);
  const rightArmGeo = buildSkinnedLoft(rightArmRings, 28, true, true, 2);
  const leftLegGeo = buildSkinnedLoft(leftLegRings, 28, true, true, 2);
  const rightLegGeo = buildSkinnedLoft(rightLegRings, 28, true, true, 2);

  // Exact-surface fast collision proxy (~1,050 verts, ~1,900 tris) slightly circumscribed around the
  // high-res visual loft (1 / cos(pi / N)) so proxy chords never dip inside smooth elbows, knees, or glutes!
  const inflateRings = (rings: LoftRing[], scale: number): LoftRing[] =>
    rings.map((r) => ({ ...r, rx: r.rx * scale, rz: r.rz * scale }));

  const colTrunkGeo = buildSkinnedLoft(inflateRings(trunkRingsBody, 1.016), 16, true, true, 1);
  applyClavicleWeights(colTrunkGeo);
  const colLeftArmGeo = buildSkinnedLoft(inflateRings(leftArmRings, 1.048), 12, true, true, 1);
  const colRightArmGeo = buildSkinnedLoft(inflateRings(rightArmRings, 1.048), 12, true, true, 1);
  const colLeftLegGeo = buildSkinnedLoft(inflateRings(leftLegRings, 1.045), 12, true, true, 1);
  const colRightLegGeo = buildSkinnedLoft(inflateRings(rightLegRings, 1.045), 12, true, true, 1);

  const collisionProxy: CollisionProxyPart[] = [
    { partId: BodyPartId.Trunk, geometry: colTrunkGeo },
    { partId: BodyPartId.LeftArm, geometry: colLeftArmGeo },
    { partId: BodyPartId.RightArm, geometry: colRightArmGeo },
    { partId: BodyPartId.LeftLeg, geometry: colLeftLegGeo },
    { partId: BodyPartId.RightLeg, geometry: colRightLegGeo },
  ];

  const makeSkinned = (geo: THREE.BufferGeometry) => {
    const mesh = new THREE.SkinnedMesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.bind(skeleton);
    return mesh;
  };

  const trunkMesh = makeSkinned(trunkGeo);
  trunkMesh.add(pelvis);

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
    collisionProxy,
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
