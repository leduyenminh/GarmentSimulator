import * as THREE from 'three';

export type FabricWeaveType = 'silk' | 'cotton' | 'linen' | 'brocade' | 'wool';

export type PatternKey =
  | 'plain'
  | 'nhat_binh_robe'
  | 'nhat_binh_sleeve'
  | 'hanfu_hem'
  | 'victorian_damask'
  | 'hakama_weave';

const normalCache = new Map<FabricWeaveType, THREE.CanvasTexture>();
const roughnessCache = new Map<FabricWeaveType, THREE.CanvasTexture>();
const patternCache = new Map<string, THREE.CanvasTexture>();

/**
 * Generates a tileable 256x256 woven cloth normal map (warp & weft threads)
 * so studio light catches real cloth micro-texture instead of looking like smooth plastic.
 */
export function getFabricNormalMap(weave: FabricWeaveType): THREE.CanvasTexture {
  const cached = normalCache.get(weave);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const freq = weave === 'silk' ? 64 : weave === 'cotton' ? 48 : weave === 'linen' ? 36 : weave === 'brocade' ? 40 : 28;
  const amp = weave === 'silk' ? 0.16 : weave === 'cotton' ? 0.28 : weave === 'linen' ? 0.36 : weave === 'brocade' ? 0.34 : 0.42;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2 * freq;
      const v = (y / size) * Math.PI * 2 * freq;

      // Interlaced twill/plain weave derivatives
      const isTwill = weave === 'silk' || weave === 'brocade';
      const phase = isTwill ? u + v * 0.5 : u;
      const gx = Math.cos(phase) * Math.sin(v * 0.5) * amp;
      const gy = Math.cos(v) * Math.sin(u * 0.5) * amp;

      // Subtle organic thread slub variation
      const slub = Math.sin(y * 0.47 + Math.sin(x * 0.12)) * 0.04;
      const nx = THREE.MathUtils.clamp((gx + slub) * 0.5 + 0.5, 0, 1);
      const ny = THREE.MathUtils.clamp((gy + slub * 0.5) * 0.5 + 0.5, 0, 1);

      const idx = (y * size + x) * 4;
      d[idx] = Math.round(nx * 255);
      d[idx + 1] = Math.round(ny * 255);
      d[idx + 2] = 248;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.needsUpdate = true;
  normalCache.set(weave, tex);
  return tex;
}

/** Generates subtle fabric roughness variation (threads slightly smoother than crevices) */
export function getFabricRoughnessMap(weave: FabricWeaveType): THREE.CanvasTexture {
  const cached = roughnessCache.get(weave);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const base = weave === 'silk' ? 168 : weave === 'brocade' ? 178 : weave === 'cotton' ? 218 : 230;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const micro =
        Math.sin((x / size) * Math.PI * 64) * Math.sin((y / size) * Math.PI * 64) * 14 +
        Math.sin(y * 0.61 + x * 0.19) * 8;
      const val = THREE.MathUtils.clamp(Math.round(base + micro), 110, 250);
      const idx = (y * size + x) * 4;
      d[idx] = val;
      d[idx + 1] = val;
      d[idx + 2] = val;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.needsUpdate = true;
  roughnessCache.set(weave, tex);
  return tex;
}

/**
 * Generates crisp 512x512 UV-mapped garment diffuse textures (razor-sharp Ngũ Sắc sleeve bands,
 * Nhật Bình embroidered rectangular collar, Hanfu gold-bordered hem, Victorian damask, etc.)
 * eliminating blurry per-vertex color bleeding completely!
 */
export function getGarmentPatternTexture(
  pattern: PatternKey,
  palette: Record<'primary' | 'secondary' | 'accent' | 'trim', string>,
  isStudioNeutral: boolean,
): THREE.CanvasTexture {
  const key = `${pattern}:${palette.primary}:${palette.secondary}:${palette.accent}:${palette.trim}:${isStudioNeutral}`;
  const cached = patternCache.get(key);
  if (cached) return cached;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base cloth fill with ultra-subtle woven tone texture
  ctx.fillStyle = palette.primary;
  ctx.fillRect(0, 0, size, size);

  // Subtle vertical & horizontal woven muslin/silk grain
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let i = 0; i < size; i += 4) {
    ctx.fillRect(i, 0, 1, size);
    ctx.fillRect(0, i, size, 1);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.025)';
  for (let i = 2; i < size; i += 4) {
    ctx.fillRect(i, 0, 1, size);
  }

  if (pattern === 'nhat_binh_sleeve') {
    // UV v=0 at shoulder (top of canvas in flipped UV, wait: CanvasTexture flipY=true so y=0 is v=1 cuff, y=512 is v=0 shoulder!)
    // Draw crisp Ngũ Sắc royal five-color cuff bands at the cuff end (v = 0.66..1.0 => canvas y = 0 .. 174)!
    const bands: Array<{ y0: number; y1: number; color: string }> = isStudioNeutral
      ? [
          { y0: 0, y1: 42, color: '#f4f1ea' },
          { y0: 42, y1: 92, color: '#cfc8bc' },
          { y0: 92, y1: 136, color: '#dcd6ca' },
          { y0: 136, y1: 162, color: '#c4bdb0' },
        ]
      : [
          { y0: 0, y1: 38, color: '#f3ede0' },   // Crisp ivory outer cuff
          { y0: 38, y1: 86, color: '#245d59' },  // Deep imperial teal
          { y0: 86, y1: 124, color: '#2a4475' }, // Royal cobalt band
          { y0: 124, y1: 164, color: '#d4a64a' },// Imperial gold brocade band
        ];
    for (const b of bands) {
      ctx.fillStyle = b.color;
      ctx.fillRect(0, b.y0, size, b.y1 - b.y0);
      // Crisp woven piping seam between bands
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0, b.y1 - 2, size, 2);
    }
    // Delicate gold brocade medallions on the gold band
    if (!isStudioNeutral) {
      ctx.strokeStyle = 'rgba(255,245,215,0.45)';
      ctx.lineWidth = 2;
      for (let x = 24; x < size; x += 48) {
        ctx.beginPath();
        ctx.arc(x, 144, 11, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  } else if (pattern === 'nhat_binh_robe') {
    // In buildTubePanel: u=0 and u=1 are front opening edges, v=0 is neck (canvas bottom y=512), v=1 is hem (canvas top y=0)
    const collarCol = isStudioNeutral ? '#dcd5c9' : palette.accent;
    const borderCol = isStudioNeutral ? '#cfc8bb' : '#245d59';

    // Crisp vertical embroidered front placket borders along u=0..0.09 and u=0.91..1.0
    const stripW = Math.round(size * 0.085);
    ctx.fillStyle = collarCol;
    ctx.fillRect(0, 0, stripW, size);
    ctx.fillRect(size - stripW, 0, stripW, size);

    // Wide rectangular upper collar (Cổ Nhật Bình) at neck v=0..0.24 => canvas y = 390..512
    const collarTopY = Math.round(size * 0.76);
    const wideW = Math.round(size * 0.22);
    ctx.fillStyle = collarCol;
    ctx.fillRect(0, collarTopY, wideW, size - collarTopY);
    ctx.fillRect(size - wideW, collarTopY, wideW, size - collarTopY);
    // Back neck collar band
    ctx.fillRect(0, Math.round(size * 0.90), size, size - Math.round(size * 0.90));

    // Crisp inner gold/teal edge piping
    ctx.fillStyle = borderCol;
    ctx.fillRect(stripW - 5, 0, 5, collarTopY);
    ctx.fillRect(size - stripW, 0, 5, collarTopY);
    ctx.fillRect(0, collarTopY, wideW, 6);
    ctx.fillRect(size - wideW, collarTopY, wideW, 6);
    ctx.fillRect(wideW - 5, collarTopY, 5, size - collarTopY);
    ctx.fillRect(size - wideW, collarTopY, 5, size - collarTopY);

    // Subtle royal roundel brocade motifs across main silk body
    if (!isStudioNeutral) {
      ctx.strokeStyle = 'rgba(218, 175, 82, 0.22)';
      ctx.lineWidth = 2;
      for (let y = 40; y < collarTopY - 20; y += 72) {
        for (let x = stripW + 36; x < size - stripW - 20; x += 72) {
          ctx.beginPath();
          ctx.arc(x, y, 16, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 8, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  } else if (pattern === 'hanfu_hem') {
    // Crisp decorative gold-woven hem band (zhuanghua / geumbak) at bottom v=0.86..1.0 => canvas y = 0..72
    const bandH = 62;
    ctx.fillStyle = isStudioNeutral ? '#dbd5ca' : palette.accent;
    ctx.fillRect(0, 14, size, bandH);
    ctx.fillStyle = isStudioNeutral ? '#c9c2b5' : palette.trim;
    ctx.fillRect(0, 14, size, 4);
    ctx.fillRect(0, 14 + bandH, size, 4);

    if (!isStudioNeutral) {
      ctx.strokeStyle = 'rgba(255,248,230,0.45)';
      ctx.lineWidth = 1.8;
      for (let x = 16; x < size; x += 32) {
        ctx.strokeRect(x, 26, 18, 36);
      }
    }
  } else if (pattern === 'victorian_damask') {
    // Subtle satin damask diamond pattern
    ctx.strokeStyle = isStudioNeutral ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.065)';
    ctx.lineWidth = 1.5;
    const step = 32;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        ctx.beginPath();
        ctx.moveTo(x + step / 2, y + 3);
        ctx.lineTo(x + step - 3, y + step / 2);
        ctx.lineTo(x + step / 2, y + step - 3);
        ctx.lineTo(x + 3, y + step / 2);
        ctx.closePath();
        ctx.stroke();
      }
    }
    // Delicate antique lace hem strip at bottom (y=0..18)
    ctx.fillStyle = isStudioNeutral ? '#e5e0d7' : palette.accent;
    ctx.fillRect(0, 0, size, 16);
  } else if (pattern === 'hakama_weave') {
    // Classic Japanese striped hakama weave (Sendaihira subtle pinstripe)
    ctx.fillStyle = isStudioNeutral ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.075)';
    for (let x = 0; x < size; x += 8) {
      ctx.fillRect(x, 0, 2, size);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  patternCache.set(key, tex);
  return tex;
}
