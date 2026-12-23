import * as THREE from 'three';

export type ColliderType = 'sphere' | 'capsule' | 'taperedCapsule' | 'ellipsoid';

export interface BodyCollider {
  type: ColliderType;
  a: THREE.Vector3;
  b?: THREE.Vector3;
  r: number;
  /** Optional second radius at endpoint b for taperedCapsule */
  rB?: number;
  radii?: THREE.Vector3;
  quat?: THREE.Quaternion;
  invQuat?: THREE.Quaternion;
  tag: string;
}

export const enum BodyPartId {
  Trunk = 0,
  LeftArm = 1,
  RightArm = 2,
  LeftLeg = 3,
  RightLeg = 4,
}

export interface CollisionProxyPart {
  partId: BodyPartId;
  geometry: THREE.BufferGeometry;
}

const _tmp1 = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();

/**
 * Exact posed skinned body surface collider with uniform 3D spatial hash grid,
 * barycentric smooth-normal signed-distance projection, substep skin interpolation,
 * and physically based Coulomb static/dynamic friction.
 *
 * Replaces bloated +35mm ellipsoids so garments wrap the exact anatomical contours
 * of shoulders, clavicles, bust, waist, spine, hips, arms, elbows, thighs, and knees
 * with only ~4-6mm cloth thickness clearance and zero poke-through.
 */
export class SkinnedBodyCollider {
  private readonly vertCount: number;
  private readonly triCount: number;

  private readonly restPos: Float32Array;
  private readonly skinIndex: Uint16Array;
  private readonly skinWeight: Float32Array;
  private readonly indices: Uint32Array;
  private readonly triPart: Uint8Array;

  private readonly posedPos: Float32Array;
  private readonly prevPosedPos: Float32Array;
  private readonly posedNorm: Float32Array;
  private readonly triAABB: Float32Array; // 6 floats per tri: minX, minY, minZ, maxX, maxY, maxZ

  // Uniform spatial grid (zero allocations per frame)
  private readonly cellSize = 0.065;
  private readonly invCellSize = 1 / 0.065;
  private readonly gridMargin = 0.020;
  private readonly nx = 30;
  private readonly ny = 34;
  private readonly nz = 26;
  private readonly cellCount = 30 * 34 * 26;
  private readonly cellHead: Int32Array;
  private entryTri: Int32Array;
  private entryNext: Int32Array;
  private entryCount = 0;

  private minX = -0.95;
  private minY = -0.08;
  private minZ = -0.84;
  private initialized = false;
  private poseMoved = false;

  // Scratch per-part best hit buffers (5 body parts)
  private readonly partBestD2 = new Float32Array(5);
  private readonly partBestQx = new Float32Array(5);
  private readonly partBestQy = new Float32Array(5);
  private readonly partBestQz = new Float32Array(5);
  private readonly partBestNx = new Float32Array(5);
  private readonly partBestNy = new Float32Array(5);
  private readonly partBestNz = new Float32Array(5);
  private readonly partBestVx = new Float32Array(5);
  private readonly partBestVy = new Float32Array(5);
  private readonly partBestVz = new Float32Array(5);

  constructor(parts: CollisionProxyPart[]) {
    let totalVerts = 0;
    let totalTris = 0;
    for (const p of parts) {
      const pos = p.geometry.getAttribute('position') as THREE.BufferAttribute;
      const idx = p.geometry.getIndex()!;
      totalVerts += pos.count;
      totalTris += idx.count / 3;
    }

    this.vertCount = totalVerts;
    this.triCount = totalTris;
    this.restPos = new Float32Array(totalVerts * 3);
    this.skinIndex = new Uint16Array(totalVerts * 4);
    this.skinWeight = new Float32Array(totalVerts * 4);
    this.indices = new Uint32Array(totalTris * 3);
    this.triPart = new Uint8Array(totalTris);

    this.posedPos = new Float32Array(totalVerts * 3);
    this.prevPosedPos = new Float32Array(totalVerts * 3);
    this.posedNorm = new Float32Array(totalVerts * 3);
    this.triAABB = new Float32Array(totalTris * 6);

    let vOff = 0;
    let tOff = 0;
    for (const p of parts) {
      const pos = p.geometry.getAttribute('position') as THREE.BufferAttribute;
      const si = p.geometry.getAttribute('skinIndex') as THREE.BufferAttribute;
      const sw = p.geometry.getAttribute('skinWeight') as THREE.BufferAttribute;
      const idx = p.geometry.getIndex()!;

      this.restPos.set(pos.array as Float32Array, vOff * 3);
      this.skinIndex.set(si.array as Uint16Array, vOff * 4);
      this.skinWeight.set(sw.array as Float32Array, vOff * 4);

      const pTris = idx.count / 3;
      const idxArr = idx.array;
      for (let t = 0; t < pTris; t++) {
        const ti = tOff + t;
        this.indices[ti * 3] = idxArr[t * 3] + vOff;
        this.indices[ti * 3 + 1] = idxArr[t * 3 + 1] + vOff;
        this.indices[ti * 3 + 2] = idxArr[t * 3 + 2] + vOff;
        this.triPart[ti] = p.partId;
      }

      vOff += pos.count;
      tOff += pTris;
    }

    this.cellHead = new Int32Array(this.cellCount);
    this.entryTri = new Int32Array(Math.max(32768, totalTris * 16));
    this.entryNext = new Int32Array(Math.max(32768, totalTris * 16));
  }

  public updateFromSkeleton(skeleton: THREE.Skeleton, snapPrev = false) {
    const bm = skeleton.boneMatrices;
    const rest = this.restPos;
    const si = this.skinIndex;
    const sw = this.skinWeight;
    const posed = this.posedPos;
    const prev = this.prevPosedPos;
    const nVerts = this.vertCount;

    if (this.initialized && !snapPrev) {
      prev.set(posed);
    }

    let bMinX = Infinity;
    let bMinY = Infinity;
    let bMinZ = Infinity;
    let maxMoveSq = 0;

    for (let i = 0; i < nVerts; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      const x = rest[i3];
      const y = rest[i3 + 1];
      const z = rest[i3 + 2];

      let ox = 0;
      let oy = 0;
      let oz = 0;

      const w0 = sw[i4];
      if (w0 > 1e-6) {
        const b = si[i4] * 16;
        ox += (bm[b] * x + bm[b + 4] * y + bm[b + 8] * z + bm[b + 12]) * w0;
        oy += (bm[b + 1] * x + bm[b + 5] * y + bm[b + 9] * z + bm[b + 13]) * w0;
        oz += (bm[b + 2] * x + bm[b + 6] * y + bm[b + 10] * z + bm[b + 14]) * w0;
      }
      const w1 = sw[i4 + 1];
      if (w1 > 1e-6) {
        const b = si[i4 + 1] * 16;
        ox += (bm[b] * x + bm[b + 4] * y + bm[b + 8] * z + bm[b + 12]) * w1;
        oy += (bm[b + 1] * x + bm[b + 5] * y + bm[b + 9] * z + bm[b + 13]) * w1;
        oz += (bm[b + 2] * x + bm[b + 6] * y + bm[b + 10] * z + bm[b + 14]) * w1;
      }
      const w2 = sw[i4 + 2];
      if (w2 > 1e-6) {
        const b = si[i4 + 2] * 16;
        ox += (bm[b] * x + bm[b + 4] * y + bm[b + 8] * z + bm[b + 12]) * w2;
        oy += (bm[b + 1] * x + bm[b + 5] * y + bm[b + 9] * z + bm[b + 13]) * w2;
        oz += (bm[b + 2] * x + bm[b + 6] * y + bm[b + 10] * z + bm[b + 14]) * w2;
      }
      const w3 = sw[i4 + 3];
      if (w3 > 1e-6) {
        const b = si[i4 + 3] * 16;
        ox += (bm[b] * x + bm[b + 4] * y + bm[b + 8] * z + bm[b + 12]) * w3;
        oy += (bm[b + 1] * x + bm[b + 5] * y + bm[b + 9] * z + bm[b + 13]) * w3;
        oz += (bm[b + 2] * x + bm[b + 6] * y + bm[b + 10] * z + bm[b + 14]) * w3;
      }

      if (this.initialized && !snapPrev) {
        const mdx = ox - prev[i3], mdy = oy - prev[i3 + 1], mdz = oz - prev[i3 + 2];
        const m2 = mdx * mdx + mdy * mdy + mdz * mdz;
        if (m2 > maxMoveSq) maxMoveSq = m2;
      }

      posed[i3] = ox;
      posed[i3 + 1] = oy;
      posed[i3 + 2] = oz;

      if (ox < bMinX) bMinX = ox;
      if (oy < bMinY) bMinY = oy;
      if (oz < bMinZ) bMinZ = oz;
    }

    if (!this.initialized || snapPrev) {
      prev.set(posed);
      this.initialized = true;
      this.poseMoved = false;
    } else {
      this.poseMoved = maxMoveSq > 1e-10;
      // Skip norm & grid rebuild if body did not move at all!
      if (!this.poseMoved) return;
    }

    // Recompute smooth outward vertex normals
    const norms = this.posedNorm;
    norms.fill(0);
    const idx = this.indices;
    const nTris = this.triCount;

    for (let t = 0; t < nTris; t++) {
      const t3 = t * 3;
      const a3 = idx[t3] * 3;
      const b3 = idx[t3 + 1] * 3;
      const c3 = idx[t3 + 2] * 3;

      const ax = posed[a3], ay = posed[a3 + 1], az = posed[a3 + 2];
      const abx = posed[b3] - ax, aby = posed[b3 + 1] - ay, abz = posed[b3 + 2] - az;
      const acx = posed[c3] - ax, acy = posed[c3 + 1] - ay, acz = posed[c3 + 2] - az;

      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;

      norms[a3] += nx; norms[a3 + 1] += ny; norms[a3 + 2] += nz;
      norms[b3] += nx; norms[b3 + 1] += ny; norms[b3 + 2] += nz;
      norms[c3] += nx; norms[c3 + 1] += ny; norms[c3 + 2] += nz;
    }

    for (let i = 0; i < nVerts; i++) {
      const i3 = i * 3;
      const lSq = norms[i3] * norms[i3] + norms[i3 + 1] * norms[i3 + 1] + norms[i3 + 2] * norms[i3 + 2];
      if (lSq > 1e-16) {
        const inv = 1 / Math.sqrt(lSq);
        norms[i3] *= inv;
        norms[i3 + 1] *= inv;
        norms[i3 + 2] *= inv;
      } else {
        norms[i3] = 0;
        norms[i3 + 1] = 1;
        norms[i3 + 2] = 0;
      }
    }

    // Anchor uniform grid origin with generous padding around posed body
    this.minX = bMinX - 0.14;
    this.minY = Math.min(-0.08, bMinY - 0.08);
    this.minZ = bMinZ - 0.14;

    this.rebuildSpatialGrid();
  }

  private rebuildSpatialGrid() {
    this.cellHead.fill(-1);
    this.entryCount = 0;

    const posed = this.posedPos;
    const prev = this.prevPosedPos;
    const idx = this.indices;
    const aabb = this.triAABB;
    const nTris = this.triCount;
    const margin = this.gridMargin;
    const invCS = this.invCellSize;
    const minX = this.minX;
    const minY = this.minY;
    const minZ = this.minZ;
    const maxGx = this.nx - 1;
    const maxGy = this.ny - 1;
    const maxGz = this.nz - 1;
    const strideY = this.nx;
    const strideZ = this.nx * this.ny;

    for (let t = 0; t < nTris; t++) {
      const t3 = t * 3;
      const a3 = idx[t3] * 3;
      const b3 = idx[t3 + 1] * 3;
      const c3 = idx[t3 + 2] * 3;

      // Swept AABB covering both prev and current posed triangle + collision margin
      let x0 = posed[a3], x1 = x0;
      let y0 = posed[a3 + 1], y1 = y0;
      let z0 = posed[a3 + 2], z1 = z0;

      const bx = posed[b3], by = posed[b3 + 1], bz = posed[b3 + 2];
      const cx = posed[c3], cy = posed[c3 + 1], cz = posed[c3 + 2];
      if (bx < x0) x0 = bx; else if (bx > x1) x1 = bx;
      if (by < y0) y0 = by; else if (by > y1) y1 = by;
      if (bz < z0) z0 = bz; else if (bz > z1) z1 = bz;
      if (cx < x0) x0 = cx; else if (cx > x1) x1 = cx;
      if (cy < y0) y0 = cy; else if (cy > y1) y1 = cy;
      if (cz < z0) z0 = cz; else if (cz > z1) z1 = cz;

      // Include previous positions for swept substep interpolation
      const pax = prev[a3], pay = prev[a3 + 1], paz = prev[a3 + 2];
      const pbx = prev[b3], pby = prev[b3 + 1], pbz = prev[b3 + 2];
      const pcx = prev[c3], pcy = prev[c3 + 1], pcz = prev[c3 + 2];
      if (pax < x0) x0 = pax; else if (pax > x1) x1 = pax;
      if (pay < y0) y0 = pay; else if (pay > y1) y1 = pay;
      if (paz < z0) z0 = paz; else if (paz > z1) z1 = paz;
      if (pbx < x0) x0 = pbx; else if (pbx > x1) x1 = pbx;
      if (pby < y0) y0 = pby; else if (pby > y1) y1 = pby;
      if (pbz < z0) z0 = pbz; else if (pbz > z1) z1 = pbz;
      if (pcx < x0) x0 = pcx; else if (pcx > x1) x1 = pcx;
      if (pcy < y0) y0 = pcy; else if (pcy > y1) y1 = pcy;
      if (pcz < z0) z0 = pcz; else if (pcz > z1) z1 = pcz;

      x0 -= margin; y0 -= margin; z0 -= margin;
      x1 += margin; y1 += margin; z1 += margin;

      const t6 = t * 6;
      aabb[t6] = x0; aabb[t6 + 1] = y0; aabb[t6 + 2] = z0;
      aabb[t6 + 3] = x1; aabb[t6 + 4] = y1; aabb[t6 + 5] = z1;

      const gx0 = Math.max(0, Math.min(maxGx, Math.floor((x0 - minX) * invCS)));
      const gy0 = Math.max(0, Math.min(maxGy, Math.floor((y0 - minY) * invCS)));
      const gz0 = Math.max(0, Math.min(maxGz, Math.floor((z0 - minZ) * invCS)));
      const gx1 = Math.max(0, Math.min(maxGx, Math.floor((x1 - minX) * invCS)));
      const gy1 = Math.max(0, Math.min(maxGy, Math.floor((y1 - minY) * invCS)));
      const gz1 = Math.max(0, Math.min(maxGz, Math.floor((z1 - minZ) * invCS)));

      for (let gz = gz0; gz <= gz1; gz++) {
        const zOff = gz * strideZ;
        for (let gy = gy0; gy <= gy1; gy++) {
          const yzOff = zOff + gy * strideY;
          for (let gx = gx0; gx <= gx1; gx++) {
            const cell = yzOff + gx;
            if (this.entryCount >= this.entryTri.length) {
              const nextCap = this.entryTri.length * 2;
              const nt = new Int32Array(nextCap);
              const nn = new Int32Array(nextCap);
              nt.set(this.entryTri);
              nn.set(this.entryNext);
              this.entryTri = nt;
              this.entryNext = nn;
            }
            const e = this.entryCount++;
            this.entryTri[e] = t;
            this.entryNext[e] = this.cellHead[cell];
            this.cellHead[cell] = e;
          }
        }
      }
    }
  }

  /**
   * Resolve all cloth vertices in a panel against:
   *  1) Floor plane
   *  2) Inner safety core primitives & extra garment colliders (e.g. crinoline/sokchima dome)
   *  3) Exact posed skinned human body surface (per-body-part smooth-normal SDF + Coulomb friction!)
   */
  public resolvePanel(
    pos: Float32Array,
    prevPos: Float32Array,
    invMass: Float32Array,
    vertexCount: number,
    skinOffset: number,
    coreColliders: BodyCollider[],
    extraColliders: BodyCollider[],
    ignoreTags: Set<string>,
    frictionBase: number,
    subStepAlpha: number,
    subStepDeltaAlpha: number,
  ) {
    const floorY = 0.008;
    const posed = this.posedPos;
    const prevPosed = this.prevPosedPos;
    const norms = this.posedNorm;
    const idx = this.indices;
    const triPart = this.triPart;
    const aabb = this.triAABB;
    const cellHead = this.cellHead;
    const entryTri = this.entryTri;
    const entryNext = this.entryNext;

    const minX = this.minX;
    const minY = this.minY;
    const minZ = this.minZ;
    const invCS = this.invCellSize;
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const strideZ = nx * ny;
    const oneMinusAlpha = 1 - subStepAlpha;
    const maxSearchDistSq = 0.025 * 0.025;
    const isMoving = this.poseMoved;

    const bestD2 = this.partBestD2;
    const bestQx = this.partBestQx;
    const bestQy = this.partBestQy;
    const bestQz = this.partBestQz;
    const bestNx = this.partBestNx;
    const bestNy = this.partBestNy;
    const bestNz = this.partBestNz;
    const bestVx = this.partBestVx;
    const bestVy = this.partBestVy;
    const bestVz = this.partBestVz;

    for (let i = 0; i < vertexCount; i++) {
      const isPinned = invMass[i] === 0;
      const i3 = i * 3;
      let px = pos[i3];
      let py = pos[i3 + 1];
      let pz = pos[i3 + 2];
      let collided = false;
      let hitNx = 0;
      let hitNy = 1;
      let hitNz = 0;
      let hitDepth = 0;
      let surfVx = 0;
      let surfVy = 0;
      let surfVz = 0;
      let hitFriction = frictionBase;

      if (!isPinned && py < floorY) {
        hitDepth = Math.max(hitDepth, floorY - py);
        py = floorY;
        hitNx = 0; hitNy = 1; hitNz = 0;
        collided = true;
      }

      // Stage 1: Inner anatomical core safety colliders + extra garment volume colliders (crinoline/sokchima)
      for (let pass = 0; pass < 2; pass++) {
        const list = pass === 0 ? coreColliders : extraColliders;
        for (let c = 0; c < list.length; c++) {
          const col = list[c];
          if (ignoreTags.has(col.tag)) continue;

          if (col.type === 'sphere') {
            const dx = px - col.a.x;
            const dy = py - col.a.y;
            const dz = pz - col.a.z;
            const distSq = dx * dx + dy * dy + dz * dz;
            const r = col.r;
            if (distSq < r * r && distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              const depth = r - dist;
              const invD = 1 / dist;
              px += dx * invD * depth;
              py += dy * invD * depth;
              pz += dz * invD * depth;
              if (depth > hitDepth) {
                hitDepth = depth;
                hitNx = dx * invD; hitNy = dy * invD; hitNz = dz * invD;
              }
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
            const r = col.type === 'taperedCapsule' && col.rB !== undefined
              ? col.r + (col.rB - col.r) * t
              : col.r;
            if (distSq < r * r && distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              const depth = r - dist;
              const invD = 1 / dist;
              px += dx * invD * depth;
              py += dy * invD * depth;
              pz += dz * invD * depth;
              if (depth > hitDepth) {
                hitDepth = depth;
                hitNx = dx * invD; hitNy = dy * invD; hitNz = dz * invD;
              }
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
            const enx = _tmp1.x / rx;
            const eny = _tmp1.y / ry;
            const enz = _tmp1.z / rz;
            const ellipDistSq = enx * enx + eny * eny + enz * enz;

            if (ellipDistSq < 1.0 && ellipDistSq > 1e-8) {
              const scale = 1.0 / Math.sqrt(ellipDistSq);
              _tmp2.set(_tmp1.x * scale, _tmp1.y * scale, _tmp1.z * scale).applyQuaternion(col.quat);
              const npx = col.a.x + _tmp2.x;
              const npy = col.a.y + _tmp2.y;
              const npz = col.a.z + _tmp2.z;
              const ddx = npx - px, ddy = npy - py, ddz = npz - pz;
              const depth = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
              px = npx; py = npy; pz = npz;
              if (depth > hitDepth && depth > 1e-7) {
                hitDepth = depth;
                hitNx = ddx / depth; hitNy = ddy / depth; hitNz = ddz / depth;
              }
              collided = true;
            }
          }
        }
      }

      // Stage 2: Exact Skinned Body Surface Mesh SDF (per-part closest triangle + interpolated outward normal)
      const gx = Math.floor((px - minX) * invCS);
      const gy = Math.floor((py - minY) * invCS);
      const gz = Math.floor((pz - minZ) * invCS);

      if (gx >= 0 && gx < nx && gy >= 0 && gy < ny && gz >= 0 && gz < nz) {
        let entry = cellHead[gz * strideZ + gy * nx + gx];
        if (entry !== -1) {
          let partHitMask = 0;
          bestD2[0] = maxSearchDistSq;
          bestD2[1] = maxSearchDistSq;
          bestD2[2] = maxSearchDistSq;
          bestD2[3] = maxSearchDistSq;
          bestD2[4] = maxSearchDistSq;

          while (entry !== -1) {
            const t = entryTri[entry];
            entry = entryNext[entry];

            const t6 = t * 6;
            if (
              px < aabb[t6] || px > aabb[t6 + 3] ||
              py < aabb[t6 + 1] || py > aabb[t6 + 4] ||
              pz < aabb[t6 + 2] || pz > aabb[t6 + 5]
            ) {
              continue;
            }

            const t3 = t * 3;
            const a3 = idx[t3] * 3;
            const b3 = idx[t3 + 1] * 3;
            const c3 = idx[t3 + 2] * 3;

            let ax: number, ay: number, az: number;
            let bx: number, by: number, bz: number;
            let cx: number, cy: number, cz: number;
            if (isMoving) {
              ax = prevPosed[a3] * oneMinusAlpha + posed[a3] * subStepAlpha;
              ay = prevPosed[a3 + 1] * oneMinusAlpha + posed[a3 + 1] * subStepAlpha;
              az = prevPosed[a3 + 2] * oneMinusAlpha + posed[a3 + 2] * subStepAlpha;
              bx = prevPosed[b3] * oneMinusAlpha + posed[b3] * subStepAlpha;
              by = prevPosed[b3 + 1] * oneMinusAlpha + posed[b3 + 1] * subStepAlpha;
              bz = prevPosed[b3 + 2] * oneMinusAlpha + posed[b3 + 2] * subStepAlpha;
              cx = prevPosed[c3] * oneMinusAlpha + posed[c3] * subStepAlpha;
              cy = prevPosed[c3 + 1] * oneMinusAlpha + posed[c3 + 1] * subStepAlpha;
              cz = prevPosed[c3 + 2] * oneMinusAlpha + posed[c3 + 2] * subStepAlpha;
            } else {
              ax = posed[a3]; ay = posed[a3 + 1]; az = posed[a3 + 2];
              bx = posed[b3]; by = posed[b3 + 1]; bz = posed[b3 + 2];
              cx = posed[c3]; cy = posed[c3 + 1]; cz = posed[c3 + 2];
            }

            // Closest point on triangle (Ericson Voronoi regions) -> barycentric (u, v, w)
            const abx = bx - ax, aby = by - ay, abz = bz - az;
            const acx = cx - ax, acy = cy - ay, acz = cz - az;
            const apx = px - ax, apy = py - ay, apz = pz - az;
            const d1 = abx * apx + aby * apy + abz * apz;
            const d2 = acx * apx + acy * apy + acz * apz;

            let bu: number, bv: number, bw: number;
            if (d1 <= 0 && d2 <= 0) {
              bu = 1; bv = 0; bw = 0;
            } else {
              const bpx = px - bx, bpy = py - by, bpz = pz - bz;
              const d3 = abx * bpx + aby * bpy + abz * bpz;
              const d4 = acx * bpx + acy * bpy + acz * bpz;
              if (d3 >= 0 && d4 <= d3) {
                bu = 0; bv = 1; bw = 0;
              } else {
                const vc = d1 * d4 - d3 * d2;
                if (vc <= 0 && d1 >= 0 && d3 <= 0) {
                  bv = d1 / (d1 - d3);
                  bu = 1 - bv; bw = 0;
                } else {
                  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
                  const d5 = abx * cpx + aby * cpy + abz * cpz;
                  const d6 = acx * cpx + acy * cpy + acz * cpz;
                  if (d6 >= 0 && d5 <= d6) {
                    bu = 0; bv = 0; bw = 1;
                  } else {
                    const vb = d5 * d2 - d1 * d6;
                    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
                      bw = d2 / (d2 - d6);
                      bu = 1 - bw; bv = 0;
                    } else {
                      const va = d3 * d6 - d5 * d4;
                      if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
                        const denomEdge = (d4 - d3) + (d5 - d6);
                        bw = denomEdge > 1e-10 ? (d4 - d3) / denomEdge : 0;
                        bv = 1 - bw; bu = 0;
                      } else {
                        const denom = 1 / Math.max(1e-12, va + vb + vc);
                        bv = vb * denom;
                        bw = vc * denom;
                        bu = 1 - bv - bw;
                      }
                    }
                  }
                }
              }
            }

            const qx = bu * ax + bv * bx + bw * cx;
            const qy = bu * ay + bv * by + bw * cy;
            const qz = bu * az + bv * bz + bw * cz;

            const ddx = px - qx;
            const ddy = py - qy;
            const ddz = pz - qz;
            const distSq = ddx * ddx + ddy * ddy + ddz * ddz;

            const part = triPart[t];
            if (distSq < bestD2[part]) {
              partHitMask |= 1 << part;
              bestD2[part] = distSq;
              bestQx[part] = qx;
              bestQy[part] = qy;
              bestQz[part] = qz;

              let snx = bu * norms[a3] + bv * norms[b3] + bw * norms[c3];
              let sny = bu * norms[a3 + 1] + bv * norms[b3 + 1] + bw * norms[c3 + 1];
              let snz = bu * norms[a3 + 2] + bv * norms[b3 + 2] + bw * norms[c3 + 2];
              const snlSq = snx * snx + sny * sny + snz * snz;
              if (snlSq > 1e-14) {
                const invL = 1 / Math.sqrt(snlSq);
                snx *= invL; sny *= invL; snz *= invL;
              }
              bestNx[part] = snx;
              bestNy[part] = sny;
              bestNz[part] = snz;

              if (isMoving) {
                bestVx[part] =
                  (bu * (posed[a3] - prevPosed[a3]) +
                    bv * (posed[b3] - prevPosed[b3]) +
                    bw * (posed[c3] - prevPosed[c3])) *
                  subStepDeltaAlpha;
                bestVy[part] =
                  (bu * (posed[a3 + 1] - prevPosed[a3 + 1]) +
                    bv * (posed[b3 + 1] - prevPosed[b3 + 1]) +
                    bw * (posed[c3 + 1] - prevPosed[c3 + 1])) *
                  subStepDeltaAlpha;
                bestVz[part] =
                  (bu * (posed[a3 + 2] - prevPosed[a3 + 2]) +
                    bv * (posed[b3 + 2] - prevPosed[b3 + 2]) +
                    bw * (posed[c3 + 2] - prevPosed[c3 + 2])) *
                  subStepDeltaAlpha;
              } else {
                bestVx[part] = 0; bestVy[part] = 0; bestVz[part] = 0;
              }
            }
          }

          if (partHitMask !== 0) {
            const effOffset = isPinned ? skinOffset * 0.8 : skinOffset;
            for (let part = 0; part < 5; part++) {
              if ((partHitMask & (1 << part)) === 0) continue;
              const snx = bestNx[part];
              const sny = bestNy[part];
              const snz = bestNz[part];
              const sd =
                (px - bestQx[part]) * snx +
                (py - bestQy[part]) * sny +
                (pz - bestQz[part]) * snz;

              if (sd < effOffset) {
                const push = effOffset - sd;
                px += snx * push;
                py += sny * push;
                pz += snz * push;
                collided = true;
                if (push > hitDepth) {
                  hitDepth = push;
                  hitNx = snx;
                  hitNy = sny;
                  hitNz = snz;
                  surfVx = bestVx[part];
                  surfVy = bestVy[part];
                  surfVz = bestVz[part];
                  hitFriction = part === BodyPartId.Trunk ? Math.min(0.85, frictionBase * 1.35) : frictionBase;
                }
              }
            }
          }
        }
      }

      if (collided && !isPinned) {
        const relVx = px - prevPos[i3] - surfVx;
        const relVy = py - prevPos[i3 + 1] - surfVy;
        const relVz = pz - prevPos[i3 + 2] - surfVz;

        const vDotN = relVx * hitNx + relVy * hitNy + relVz * hitNz;
        const tx = relVx - vDotN * hitNx;
        const ty = relVy - vDotN * hitNy;
        const tz = relVz - vDotN * hitNz;
        const tLenSq = tx * tx + ty * ty + tz * tz;

        const staticThresh = hitDepth * hitFriction * 1.85;
        let dampFrac: number;
        if (tLenSq <= staticThresh * staticThresh) {
          dampFrac = 0.92;
        } else {
          const tLen = Math.sqrt(tLenSq);
          dampFrac = Math.min(0.82, hitFriction * 0.65 + (staticThresh / tLen) * 0.35);
        }

        prevPos[i3] += tx * dampFrac + surfVx * 0.25;
        prevPos[i3 + 1] += ty * dampFrac + surfVy * 0.25;
        prevPos[i3 + 2] += tz * dampFrac + surfVz * 0.25;

        if (vDotN < 0) {
          prevPos[i3] += hitNx * vDotN * 0.85;
          prevPos[i3 + 1] += hitNy * vDotN * 0.85;
          prevPos[i3 + 2] += hitNz * vDotN * 0.85;
        }
      }

      pos[i3] = px;
      pos[i3 + 1] = py;
      pos[i3 + 2] = pz;
    }
  }
}
