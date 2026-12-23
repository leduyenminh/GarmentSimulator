import React, { useEffect, useRef } from 'react';

interface LightBoxWidgetProps {
  azimuth: number;
  elevation: number;
  onChange: (azimuth: number, elevation: number) => void;
}

export const LightBoxWidget: React.FC<LightBoxWidgetProps> = ({
  azimuth,
  elevation,
  onChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 310;
    const h = 136;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    // Clear studio room background
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, w, h);

    // Perspective wireframe studio room
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1;
    const bx = 56;
    const by = 24;
    const bw = w - bx * 2;
    const bh = h - by * 2;

    // Back wall
    ctx.strokeRect(bx, by, bw, bh);
    // Corner perspective lines
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(bx, by);
    ctx.moveTo(w, 0); ctx.lineTo(bx + bw, by);
    ctx.moveTo(0, h); ctx.lineTo(bx, by + bh);
    ctx.moveTo(w, h); ctx.lineTo(bx + bw, by + bh);
    // Floor grid lines
    for (let i = 1; i <= 3; i++) {
      const t = i / 4;
      const fx = bx + bw * t;
      ctx.moveTo(fx, by + bh);
      ctx.lineTo(w * t, h);
    }
    ctx.stroke();

    // Compute 3D unit light direction
    const azRad = (azimuth * Math.PI) / 180;
    const elRad = (elevation * Math.PI) / 180;
    const lx = Math.sin(azRad) * Math.cos(elRad);
    const ly = Math.sin(elRad);
    const lz = Math.cos(azRad) * Math.cos(elRad);

    const cx = w / 2;
    const cy = h / 2 + 4;
    const orbX = cx + lx * 95;
    const orbY = cy - ly * 52;
    const orbRadius = 6 + (lz + 1) * 2.2;

    // Draw line from sphere to light orb
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(orbX, orbY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw back-side orb behind sphere if lz < 0
    const drawOrb = () => {
      const glow = ctx.createRadialGradient(orbX, orbY, 1, orbX, orbY, orbRadius * 2.4);
      glow.addColorStop(0, 'rgba(251, 191, 36, 0.95)');
      glow.addColorStop(0.45, 'rgba(245, 158, 11, 0.45)');
      glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(orbX, orbY, orbRadius * 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(orbX, orbY, orbRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };

    if (lz < 0) drawOrb();

    // Central shaded studio sphere
    const sr = 24;
    const hlX = cx + lx * sr * 0.55;
    const hlY = cy - ly * sr * 0.55;
    const grad = ctx.createRadialGradient(hlX, hlY, 2, cx, cy, sr * 1.15);
    if (lz >= -0.25) {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, '#c7c3bc');
      grad.addColorStop(1, '#3b3a38');
    } else {
      // Backlit sphere silhouette with rim glow
      grad.addColorStop(0, '#5a5855');
      grad.addColorStop(0.82, '#2d2c2b');
      grad.addColorStop(1, '#d6d2cb');
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, sr, 0, Math.PI * 2);
    ctx.fill();

    if (lz >= 0) drawOrb();
  }, [azimuth, elevation]);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1; // -1..1
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1); // -1..1

    const newAz = Math.round(Math.max(-180, Math.min(180, nx * 165)));
    const newEl = Math.round(Math.max(-55, Math.min(82, ny * 80)));
    onChange(newAz, newEl);
  };

  return (
    <div className="space-y-1.5">
      <div className="rounded-lg border border-neutral-200 overflow-hidden bg-neutral-50">
        <canvas
          ref={canvasRef}
          className="w-full h-[136px] block cursor-grab active:cursor-grabbing touch-none"
          onPointerDown={(e) => {
            draggingRef.current = true;
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
        />
      </div>
      <div className="text-[11px] text-neutral-500 text-center font-mono-num">
        Azimuth {azimuth}° · Elevation {elevation}°
      </div>
    </div>
  );
};
