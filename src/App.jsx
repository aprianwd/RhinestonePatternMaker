import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  RefreshCcw,
  Upload,
  Star,
  SlidersHorizontal,
} from "lucide-react";

const VIEW = 900;
const DPI = 96;
const PNG_EXPORT_SIZE = 2000;

const STONES = [
  { name: "S", mm: 2.1, inch: 0.083 },
  { name: "M", mm: 2.9, inch: 0.114 },
  { name: "L", mm: 4.0, inch: 0.157 },
  { name: "XL", mm: 4.8, inch: 0.189 },
];

const PATTERNS = [
  { id: "normal", label: "Normal / Outline Fill" },
  { id: "outline", label: "Outline" },
  { id: "gradient", label: "Random Gradient" },
  { id: "scatter", label: "Random Scatter" },
  { id: "scatterSpray", label: "Random Scatter Spray" },
  { id: "radial", label: "Random Radial" },
];

const GRADIENTS = [
  "Bottom to Top",
  "Top to Bottom",
  "Left to Right",
  "Right to Left",
  "Center Out",
  "Edge In",
];

const BAYER = [
  [0, 48, 12, 60, 3, 51, 15, 63],
  [32, 16, 44, 28, 35, 19, 47, 31],
  [8, 56, 4, 52, 11, 59, 7, 55],
  [40, 24, 36, 20, 43, 27, 39, 23],
  [2, 50, 14, 62, 1, 49, 13, 61],
  [34, 18, 46, 30, 33, 17, 45, 29],
  [10, 58, 6, 54, 9, 57, 5, 53],
  [42, 26, 38, 22, 41, 25, 37, 21],
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const ordered = (r, c) =>
  (BAYER[((r % 8) + 8) % 8][((c % 8) + 8) % 8] + 0.5) / 64;

const noise = (a, b, c = 0) => {
  const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453123;
  return x - Math.floor(x);
};

async function loadImage(src) {
  const img = new Image();
  img.decoding = "async";

  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = src;
  });

  return img;
}

function distanceTransform(w, h, edge) {
  const inf = 1e9;
  const dist = new Float32Array(w * h);

  for (let i = 0; i < dist.length; i++) {
    dist[i] = edge[i] ? 0 : inf;
  }

  const s2 = 1.41421356;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let d = dist[i];

      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) d = Math.min(d, dist[i - w] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1] + s2);
      if (x < w - 1 && y > 0) d = Math.min(d, dist[i - w + 1] + s2);

      dist[i] = d;
    }
  }

  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let d = dist[i];

      if (x < w - 1) d = Math.min(d, dist[i + 1] + 1);
      if (y < h - 1) d = Math.min(d, dist[i + w] + 1);
      if (x < w - 1 && y < h - 1) d = Math.min(d, dist[i + w + 1] + s2);
      if (x > 0 && y < h - 1) d = Math.min(d, dist[i + w - 1] + s2);

      dist[i] = d;
    }
  }

  return dist;
}

async function buildMask({ src, wIn, hIn, threshold, invert }) {
  const img = await loadImage(src);

  const canvas = document.createElement("canvas");
  canvas.width = VIEW;
  canvas.height = VIEW;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const ratio = Math.max(0.1, wIn) / Math.max(0.1, hIn);

  let boxW = VIEW * 0.78;
  let boxH = boxW / ratio;

  if (boxH > VIEW * 0.78) {
    boxH = VIEW * 0.78;
    boxW = boxH * ratio;
  }

  const boxX = (VIEW - boxW) / 2;
  const boxY = (VIEW - boxH) / 2;

  const scale = Math.min(boxW / img.width, boxH / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;

  ctx.clearRect(0, 0, VIEW, VIEW);
  ctx.drawImage(img, drawX, drawY, drawW, drawH);

  const data = ctx.getImageData(0, 0, VIEW, VIEW).data;

  const inside = new Uint8Array(VIEW * VIEW);
  const edge = new Uint8Array(VIEW * VIEW);

  for (let y = 0; y < VIEW; y++) {
    for (let x = 0; x < VIEW; x++) {
      const k = (y * VIEW + x) * 4;

      if (data[k + 3] < 20) continue;

      const br = (data[k] + data[k + 1] + data[k + 2]) / 3;
      inside[y * VIEW + x] = invert ? br > threshold : br < threshold;
    }
  }

  for (let y = 1; y < VIEW - 1; y++) {
    for (let x = 1; x < VIEW - 1; x++) {
      const i = y * VIEW + x;
      if (!inside[i]) continue;

      edge[i] =
        !inside[i - 1] ||
        !inside[i + 1] ||
        !inside[i - VIEW] ||
        !inside[i + VIEW] ||
        !inside[i - VIEW - 1] ||
        !inside[i - VIEW + 1] ||
        !inside[i + VIEW - 1] ||
        !inside[i + VIEW + 1];
    }
  }

  const dist = distanceTransform(VIEW, VIEW, edge);

  let maxInnerDistance = 0;

  for (let i = 0; i < inside.length; i++) {
    if (inside[i] && dist[i] > maxInnerDistance) {
      maxInnerDistance = dist[i];
    }
  }

  const insideAt = (x, y) => {
    const px = Math.floor(x);
    const py = Math.floor(y);

    if (px < 0 || py < 0 || px >= VIEW || py >= VIEW) return false;

    return inside[py * VIEW + px] === 1;
  };

  const distAt = (x, y) => {
    const px = Math.floor(x);
    const py = Math.floor(y);

    if (px < 0 || py < 0 || px >= VIEW || py >= VIEW) return 1e9;

    return dist[py * VIEW + px];
  };

  return {
    insideAt,
    distAt,
    edgeAt: (x, y, t) => insideAt(x, y) && distAt(x, y) <= t,
    boxX,
    boxY,
    boxW,
    boxH,
    centerX: VIEW / 2,
    centerY: VIEW / 2,
    maxInnerDistance,
  };
}

function canPlace(points, x, y, dist) {
  const d2 = dist * dist;

  for (const p of points) {
    const dx = p.x - x;
    const dy = p.y - y;

    if (dx * dx + dy * dy < d2) return false;
  }

  return true;
}

function generateOutlineFillBase(mask, stonePx, gapPx) {
  const all = [];

  const pitch = Math.max(stonePx * 1.02, stonePx + gapPx);
  const railGap = pitch * 0.92;
  const bandWidth = Math.max(stonePx * 0.34, 2.5);
  const scanStep = Math.max(2, stonePx * 0.32);

  const maxDepth = Math.min(
    mask.maxInnerDistance,
    Math.min(mask.boxW, mask.boxH) * 0.56
  );

  const maxRail = Math.max(1, Math.floor(maxDepth / railGap));

  for (let rail = 0; rail <= maxRail; rail++) {
    const target = rail * railGap;
    const candidates = [];

    for (let y = mask.boxY; y <= mask.boxY + mask.boxH; y += scanStep) {
      for (let x = mask.boxX; x <= mask.boxX + mask.boxW; x += scanStep) {
        if (!mask.insideAt(x, y)) continue;

        const d = mask.distAt(x, y);
        if (Math.abs(d - target) > bandWidth) continue;

        candidates.push({
          x,
          y,
          rail,
          row: rail,
          col: candidates.length,
          angle: Math.atan2(y - mask.centerY, x - mask.centerX),
          radius: Math.hypot(x - mask.centerX, y - mask.centerY),
          distance: d,
          diameter: stonePx,
        });
      }
    }

    candidates.sort((a, b) => {
      if (a.angle !== b.angle) return a.angle - b.angle;
      return b.radius - a.radius;
    });

    const minDist = rail === 0 ? pitch * 1.05 : pitch * 0.82;
    let accepted = 0;

    for (const p of candidates) {
      if (!canPlace(all, p.x, p.y, minDist)) continue;

      all.push({
        ...p,
        col: accepted,
        edge: rail === 0,
      });

      accepted++;
    }
  }

  const fillStep = Math.max(2.5, stonePx * 0.36);

  for (let y = mask.boxY; y <= mask.boxY + mask.boxH; y += fillStep) {
    for (let x = mask.boxX; x <= mask.boxX + mask.boxW; x += fillStep) {
      if (!mask.insideAt(x, y)) continue;

      const d = mask.distAt(x, y);
      const rail = Math.round(d / railGap);
      if (rail < 0 || rail > maxRail) continue;

      const delta = Math.abs(d - rail * railGap);
      if (delta > bandWidth * 1.15) continue;

      if (!canPlace(all, x, y, pitch * 0.78)) continue;

      all.push({
        x,
        y,
        row: rail,
        col: all.length,
        rail,
        edge: rail === 0,
        distance: d,
        diameter: stonePx,
      });
    }
  }

  return all.sort((a, b) => {
    if (a.rail !== b.rail) return a.rail - b.rail;
    return a.col - b.col;
  });
}

function generateRandomBase(mask, stonePx, gapPx, density = 85) {
  const points = [];

  const pitch = Math.max(stonePx * 1.05, stonePx + gapPx);
  const minDist = pitch * 0.92;

  const areaEstimate = (mask.boxW * mask.boxH) / Math.max(1, pitch * pitch);

  const targetCount = Math.floor(
    areaEstimate * clamp(density / 100, 0.18, 1.25)
  );

  const attempts = Math.floor(targetCount * 26);

  let seed = 1;

  function rand() {
    const x = Math.sin(seed++ * 999.91) * 10000;
    return x - Math.floor(x);
  }

  for (let i = 0; i < attempts && points.length < targetCount; i++) {
    const x = mask.boxX + rand() * mask.boxW;
    const y = mask.boxY + rand() * mask.boxH;

    if (!mask.insideAt(x, y)) continue;
    if (mask.distAt(x, y) < stonePx * 0.35) continue;
    if (!canPlace(points, x, y, minDist)) continue;

    points.push({
      x,
      y,
      row: Math.floor(y / pitch),
      col: Math.floor(x / pitch),
      rail: Math.round(mask.distAt(x, y) / pitch),
      edge: false,
      distance: mask.distAt(x, y),
      diameter: stonePx,
    });
  }

  return points;
}

function gradientFactor(p, mask, dir) {
  const nx = (p.x - mask.boxX) / Math.max(1, mask.boxW);
  const ny = (p.y - mask.boxY) / Math.max(1, mask.boxH);

  if (dir === "Bottom to Top") return 1 - ny;
  if (dir === "Top to Bottom") return ny;
  if (dir === "Left to Right") return nx;
  if (dir === "Right to Left") return 1 - nx;

  const dx = p.x - mask.centerX;
  const dy = p.y - mask.centerY;
  const d = Math.hypot(dx, dy);
  const max = Math.hypot(mask.boxW, mask.boxH) / 2;

  if (dir === "Center Out") return 1 - Math.min(1, d / Math.max(1, max));
  if (dir === "Edge In") return Math.min(1, d / Math.max(1, max));

  return 1;
}

function makePattern({
  base,
  mask,
  pattern,
  stonePx,
  density,
  randomness,
  outlineThickness,
  gradientDirection,
  sprayDistance,
  sprayFade,
}) {
  if (pattern === "normal") return base;

  if (pattern === "outline") {
    const layers = Math.max(
      1,
      Math.round(outlineThickness / Math.max(3, stonePx * 0.7))
    );

    return base.filter((p) => (p.rail ?? 0) < layers);
  }

  if (pattern === "gradient") {
    return base.filter((p) => {
      const g = gradientFactor(p, mask, gradientDirection);

      // Angka ini bikin area utama gradient lebih padat.
      // Semakin tinggi minimum density, semakin penuh bagian tipisnya juga.
      const strength = Math.pow(clamp(g, 0, 1), 0.72);

      const keep = clamp(0.25 + strength * (density / 100) * 1.2, 0, 1);

      return keep >= ordered(p.row, p.col);
    });
  }

  if (pattern === "scatter") {
    const jitter = (randomness / 100) * stonePx * 0.55;

    return base.map((p) => ({
      ...p,
      x: p.x + (noise(p.row, p.col, 1) - 0.5) * jitter,
      y: p.y + (noise(p.row, p.col, 2) - 0.5) * jitter,
    }));
  }

  if (pattern === "radial") {
    return base.filter((p) => {
      const a = Math.atan2(p.y - mask.centerY, p.x - mask.centerX);
      const wave = (Math.sin(a * 9) + 1) / 2;

      return wave >= ordered(p.row, p.col) * 0.9;
    });
  }

  if (pattern === "scatterSpray") {
    const result = [...base];

    const sprayPx = sprayDistance * DPI;
    const sourceRate = clamp(0.18 + density / 160, 0.18, 0.7);
    const sprayCount = density < 40 ? 1 : density < 70 ? 2 : 3;
    const spread = 0.35 + (randomness / 100) * 1.1;
    const fadePower = 1 + ((sprayFade - 1) / 4) * 2.2;

    const sources = base.filter((p) => ordered(p.row, p.col) < sourceRate);

    for (const p of sources) {
      const baseAngle = Math.atan2(p.y - mask.centerY, p.x - mask.centerX);

      for (let i = 1; i <= sprayCount; i++) {
        const t = i / (sprayCount + 0.5);
        const r = Math.pow(t, fadePower) * sprayPx;
        const a = baseAngle + (noise(p.row, p.col, i) - 0.5) * spread;

        const x = p.x + Math.cos(a) * r;
        const y = p.y + Math.sin(a) * r;

        if (
          x < mask.boxX - sprayPx ||
          x > mask.boxX + mask.boxW + sprayPx ||
          y < mask.boxY - sprayPx ||
          y > mask.boxY + mask.boxH + sprayPx
        ) {
          continue;
        }

        if (mask.insideAt(x, y)) continue;
        if (!canPlace(result, x, y, stonePx * 0.85)) continue;

        result.push({
          x,
          y,
          row: p.row,
          col: p.col,
          diameter: stonePx * clamp(0.85 - i * 0.08, 0.55, 1),
        });
      }
    }

    return result;
  }

  return base;
}

function svgString({ stones, stoneColor, bgColor, addBackground }) {
  const circles = stones
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="${(
          (p.diameter || 8) / 2
        ).toFixed(2)}" fill="${stoneColor}"/>`
    )
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${VIEW}" height="${VIEW}" viewBox="0 0 ${VIEW} ${VIEW}" preserveAspectRatio="xMidYMid meet">
      ${
        addBackground
          ? `<rect width="${VIEW}" height="${VIEW}" fill="${bgColor}"/>`
          : ""
      }
      ${circles}
    </svg>
  `;
}

async function svgToPng(svg, exportSize = PNG_EXPORT_SIZE) {
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const img = new Image();

  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = url;
  });

  const canvas = document.createElement("canvas");
  canvas.width = exportSize;
  canvas.height = exportSize;

  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, exportSize, exportSize);
  ctx.drawImage(img, 0, 0, exportSize, exportSize);

  URL.revokeObjectURL(url);

  return new Promise((res) => canvas.toBlob(res, "image/png"));
}

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;
  a.click();

  URL.revokeObjectURL(url);
}

export default function App() {
  const inputRef = useRef(null);

  const [imageSrc, setImageSrc] = useState(null);
  const [fileName, setFileName] = useState("");

  const [pattern, setPattern] = useState("normal");
  const [gradientDirection, setGradientDirection] = useState("Bottom to Top");

  const [stoneSize, setStoneSize] = useState(STONES[1]);
  const [unit, setUnit] = useState("in");

  const [designW, setDesignW] = useState(8);
  const [designH, setDesignH] = useState(8);

  const [spacing, setSpacing] = useState(0.031);
  const [threshold, setThreshold] = useState(107);
  const [invert, setInvert] = useState(false);

  const [density, setDensity] = useState(90);
  const [outlineThickness, setOutlineThickness] = useState(18);
  const [randomness, setRandomness] = useState(20);

  const [sprayDistance, setSprayDistance] = useState(1);
  const [sprayFade, setSprayFade] = useState(3);

  const [stoneColor, setStoneColor] = useState("#f5f5f5");
  const [bgColor, setBgColor] = useState("#050505");
  const [addBackground, setAddBackground] = useState(true);

  const [stones, setStones] = useState([]);
  const [busy, setBusy] = useState(false);

  const designWIn = unit === "in" ? designW : designW / 25.4;
  const designHIn = unit === "in" ? designH : designH / 25.4;

  const stonePx = useMemo(
    () => Math.max(3, Math.round(stoneSize.inch * DPI)),
    [stoneSize]
  );

  const gapPx = useMemo(
    () =>
      Math.max(
        0,
        Math.round((unit === "in" ? spacing : spacing / 25.4) * DPI)
      ),
    [spacing, unit]
  );

  const svg = useMemo(
    () => svgString({ stones, stoneColor, bgColor, addBackground }),
    [stones, stoneColor, bgColor, addBackground]
  );

  useEffect(() => {
    let cancelled = false;

    async function run() {
      if (!imageSrc) {
        setStones([]);
        return;
      }

      setBusy(true);

      try {
        const mask = await buildMask({
          src: imageSrc,
          wIn: designWIn,
          hIn: designHIn,
          threshold,
          invert,
        });

        const base =
          pattern === "normal" || pattern === "outline"
            ? generateOutlineFillBase(mask, stonePx, gapPx)
            : generateRandomBase(mask, stonePx, gapPx, density);

        const result = makePattern({
          base,
          mask,
          pattern,
          stonePx,
          density,
          randomness,
          outlineThickness,
          gradientDirection,
          sprayDistance,
          sprayFade,
        });

        if (!cancelled) setStones(result);
      } catch (err) {
        console.error(err);
        if (!cancelled) setStones([]);
      } finally {
        if (!cancelled) setBusy(false);
      }
    }

    const timer = setTimeout(run, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    imageSrc,
    designWIn,
    designHIn,
    threshold,
    invert,
    stonePx,
    gapPx,
    pattern,
    density,
    randomness,
    outlineThickness,
    gradientDirection,
    sprayDistance,
    sprayFade,
  ]);

  const handleFile = (file) => {
    if (!file) return;

    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = () => setImageSrc(reader.result);
    reader.readAsDataURL(file);
  };

  const reset = () => {
    setImageSrc(null);
    setFileName("");
    setPattern("normal");
    setGradientDirection("Bottom to Top");
    setStoneSize(STONES[1]);
    setUnit("in");
    setDesignW(8);
    setDesignH(8);
    setSpacing(0.031);
    setThreshold(107);
    setInvert(false);
    setDensity(90);
    setOutlineThickness(18);
    setRandomness(20);
    setSprayDistance(1);
    setSprayFade(3);
    setStoneColor("#f5f5f5");
    setBgColor("#050505");
    setAddBackground(true);
    setStones([]);
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#050712] text-white lg:h-screen lg:overflow-hidden">
      <div className="fixed inset-0 pointer-events-none opacity-70">
        <div className="absolute -left-24 -top-32 h-96 w-96 rounded-full bg-cyan-400/30 blur-3xl" />
        <div className="absolute right-0 top-32 h-[30rem] w-[30rem] rounded-full bg-fuchsia-500/25 blur-3xl" />
        <div className="absolute bottom-[-8rem] left-1/3 h-[28rem] w-[28rem] rounded-full bg-indigo-600/30 blur-3xl" />
      </div>

      <div className="relative mx-auto grid min-h-screen max-w-[1500px] grid-cols-1 gap-6 p-5 lg:h-screen lg:grid-cols-[500px_1fr] lg:overflow-hidden lg:p-8">
        <aside className="rounded-[2rem] border border-white/15 bg-white/[0.08] p-5 shadow-2xl shadow-black/40 backdrop-blur-2xl lg:h-full lg:overflow-y-auto lg:p-6">
          <div className="mb-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs text-cyan-100 backdrop-blur-xl">
              <Star size={14} /> Made by Godspeed Studios
            </div>

            <h1 className="mt-4 text-2xl font-black tracking-tight">
              Rhinestone Pattern Maker
            </h1>

            <p className="mt-1 text-sm text-white/55">
              Turn your logos/image to rhinestone pattern
            </p>
          </div>

          <GlassSection title="1) Upload Logo">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFile(e.dataTransfer.files?.[0]);
              }}
              className="rounded-3xl border border-dashed border-white/25 bg-black/20 p-6 text-center"
            >
              <input
                ref={inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                hidden
                onChange={(e) => handleFile(e.target.files?.[0])}
              />

              <Upload size={44} className="mx-auto mb-3 text-cyan-200" />

              <p className="text-sm text-white/80">
                Drag & drop,{" "}
                <button
                  type="button"
                  className="text-cyan-200 underline"
                  onClick={() => inputRef.current?.click()}
                >
                  upload
                </button>{" "}
                image here.
              </p>

              <p className="mt-2 text-xs text-white/40">
                PNG / JPG / WEBP / SVG, high contrast recommended
              </p>

              {fileName && (
                <div className="mt-4 rounded-full border border-emerald-300/25 bg-emerald-400/10 px-3 py-1 text-xs text-emerald-200">
                  {fileName}
                </div>
              )}
            </div>
          </GlassSection>

          <GlassSection title="2) Pattern">
            <Select
              value={pattern}
              onChange={setPattern}
              options={PATTERNS.map((p) => ({
                value: p.id,
                label: p.label,
              }))}
            />
          </GlassSection>

          {pattern === "gradient" && (
            <GlassSection title="Gradient Direction">
              <Select
                value={gradientDirection}
                onChange={setGradientDirection}
                options={GRADIENTS.map((g) => ({
                  value: g,
                  label: g,
                }))}
              />
            </GlassSection>
          )}

          <GlassSection title="3) Stone Size">
            <div className="grid grid-cols-4 gap-2">
              {STONES.map((s) => (
                <button
                  type="button"
                  key={s.name}
                  onClick={() => setStoneSize(s)}
                  className={`rounded-2xl border px-3 py-3 transition ${
                    stoneSize.name === s.name
                      ? "border-cyan-200/60 bg-cyan-300/25 shadow-lg shadow-cyan-500/20"
                      : "border-white/10 bg-white/5 hover:bg-white/10"
                  }`}
                >
                  <div className="font-bold">{s.name}</div>
                  <div className="text-[11px] text-white/50">
                    {s.mm.toFixed(1)}mm
                  </div>
                </button>
              ))}
            </div>
          </GlassSection>

          <GlassSection title="4) Dimensions">
            <div className="mb-3 inline-flex overflow-hidden rounded-2xl border border-white/15 bg-black/20">
              <button
                type="button"
                className={`px-4 py-2 text-sm ${
                  unit === "in" ? "bg-white/20" : ""
                }`}
                onClick={() => setUnit("in")}
              >
                in
              </button>

              <button
                type="button"
                className={`px-4 py-2 text-sm ${
                  unit === "mm" ? "bg-white/20" : ""
                }`}
                onClick={() => setUnit("mm")}
              >
                mm
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <NumberInput label="Width" value={designW} setValue={setDesignW} />
              <NumberInput label="Height" value={designH} setValue={setDesignH} />
            </div>
          </GlassSection>

          <GlassSection title="5) Spacing & Threshold">
            <Slider
              label={`Spacing (${unit})`}
              value={spacing}
              min={unit === "in" ? 0 : 0}
              max={unit === "in" ? 0.12 : 3}
              step={unit === "in" ? 0.001 : 0.1}
              onChange={setSpacing}
              format={(v) => (unit === "in" ? v.toFixed(3) : v.toFixed(1))}
            />

            <Slider
              label="Threshold"
              value={threshold}
              min={30}
              max={230}
              step={1}
              onChange={setThreshold}
            />

            <Check label="Invert fill" checked={invert} setChecked={setInvert} />
          </GlassSection>

          {(pattern === "gradient" ||
            pattern === "scatter" ||
            pattern === "scatterSpray") && (
            <GlassSection title="Density">
              <Slider
                label="Density"
                value={density}
                min={10}
                max={100}
                step={1}
                onChange={setDensity}
              />
            </GlassSection>
          )}

          {pattern === "outline" && (
            <GlassSection title="Outline Settings">
              <Slider
                label="Outline Thickness"
                value={outlineThickness}
                min={4}
                max={80}
                step={1}
                onChange={setOutlineThickness}
              />
            </GlassSection>
          )}

          {(pattern === "scatter" ||
            pattern === "scatterSpray" ||
            pattern === "radial") && (
            <GlassSection title="Variation">
              <Slider
                label="Randomness / Spread"
                value={randomness}
                min={0}
                max={100}
                step={1}
                onChange={setRandomness}
              />
            </GlassSection>
          )}

          {pattern === "scatterSpray" && (
            <GlassSection title="Scatter Spray">
              <Slider
                label="Spray Distance"
                value={sprayDistance}
                min={0.25}
                max={3}
                step={0.05}
                onChange={setSprayDistance}
                format={(v) => `${v.toFixed(2)} in`}
              />

              <Slider
                label="Spray Fade"
                value={sprayFade}
                min={1}
                max={5}
                step={1}
                onChange={setSprayFade}
              />
            </GlassSection>
          )}

          <GlassSection title="Appearance">
            <Check
              label="Add background"
              checked={addBackground}
              setChecked={setAddBackground}
            />

            <div className="grid grid-cols-2 gap-3">
              <ColorInput
                label="Stone"
                value={stoneColor}
                setValue={setStoneColor}
              />
              <ColorInput
                label="Background"
                value={bgColor}
                setValue={setBgColor}
              />
            </div>
          </GlassSection>
        </aside>

        <main className="flex min-h-[620px] flex-col overflow-y-auto rounded-[2rem] border border-white/15 bg-white/[0.08] p-5 shadow-2xl shadow-black/40 backdrop-blur-2xl lg:h-full lg:min-h-0 lg:p-6">
          <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs text-white/65">
                <SlidersHorizontal size={14} /> Live Preview
              </div>

              <h2 className="mt-3 text-3xl font-black tracking-tight">
                Rhinestone Output
              </h2>

              <p className="mt-1 text-sm text-white/50">
                Normal: outline-fill. Gradient: dense random filter.
              </p>
            </div>

            <div className="rounded-3xl border border-white/15 bg-black/20 px-5 py-3 text-right backdrop-blur-xl">
              <div className="text-xs uppercase tracking-widest text-white/40">
                Total Stones
              </div>

              <div className="text-3xl font-black">{stones.length}</div>
            </div>
          </div>

          <div className="flex items-center justify-center">
            <div className="relative flex aspect-square w-full max-w-[760px] items-center justify-center overflow-hidden rounded-[2rem] border border-white/10 bg-black/35 shadow-inner shadow-black/60">
              {!imageSrc ? (
                <div className="text-white/35">Upload an image to begin</div>
              ) : (
                <div
                  className="preview-svg h-full w-full p-6"
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              )}

              {busy && (
                <div className="absolute right-5 top-5 rounded-full border border-yellow-200/30 bg-yellow-300/15 px-4 py-2 text-sm text-yellow-100 backdrop-blur-xl">
                  Updating preview...
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              type="button"
              disabled={!stones.length}
              onClick={() =>
                download(
                  `rhinestone-${pattern}.svg`,
                  new Blob([svg], {
                    type: "image/svg+xml;charset=utf-8",
                  })
                )
              }
              className="rounded-2xl border border-emerald-300/20 bg-emerald-400/20 px-5 py-4 font-bold text-emerald-50 transition hover:bg-emerald-400/30 disabled:opacity-40"
            >
              <Download className="mr-2 inline" size={18} />
              Download SVG
            </button>

            <button
              type="button"
              disabled={!stones.length}
              onClick={async () =>
                download(
                  `rhinestone-${pattern}-${PNG_EXPORT_SIZE}px.png`,
                  await svgToPng(svg, PNG_EXPORT_SIZE)
                )
              }
              className="rounded-2xl border border-cyan-300/20 bg-cyan-400/20 px-5 py-4 font-bold text-cyan-50 transition hover:bg-cyan-400/30 disabled:opacity-40"
            >
              <Download className="mr-2 inline" size={18} />
              Download PNG
            </button>

            <button
              type="button"
              onClick={reset}
              className="rounded-2xl border border-amber-300/20 bg-amber-400/20 px-5 py-4 font-bold text-amber-50 transition hover:bg-amber-400/30"
            >
              <RefreshCcw className="mr-2 inline" size={18} />
              Reset Form
            </button>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Info
              label="Pattern"
              value={PATTERNS.find((p) => p.id === pattern)?.label || "-"}
            />

            <Info
              label="Stone"
              value={`${stoneSize.name} / ${stoneSize.mm.toFixed(1)}mm`}
            />

            <Info label="Size" value={`${designW} × ${designH} ${unit}`} />
            <Info label="Spacing" value={`${spacing} ${unit}`} />
          </div>
        </main>
      </div>
    </div>
  );
}

function GlassSection({ title, children }) {
  return (
    <section className="mb-5 rounded-3xl border border-white/10 bg-white/[0.055] p-4 shadow-lg shadow-black/10 backdrop-blur-xl">
      <h3 className="mb-3 text-sm font-bold text-white/85">{title}</h3>
      {children}
    </section>
  );
}

function Select({ value, onChange, options }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-white outline-none backdrop-blur-xl"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value} className="bg-slate-950">
          {o.label}
        </option>
      ))}
    </select>
  );
}

function NumberInput({ label, value, setValue }) {
  return (
    <label className="block text-sm text-white/55">
      <span>{label}</span>

      <input
        type="number"
        min="1"
        step="0.1"
        value={value}
        onChange={(e) => setValue(Number(e.target.value))}
        className="mt-2 w-full rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-white outline-none"
      />
    </label>
  );
}

function ColorInput({ label, value, setValue }) {
  return (
    <label className="block text-sm text-white/55">
      <span>{label}</span>

      <input
        type="color"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="mt-2 h-12 w-full rounded-2xl border border-white/10 bg-black/25 p-1"
      />
    </label>
  );
}

function Check({ label, checked, setChecked }) {
  return (
    <label className="mt-3 flex items-center gap-3 text-sm text-white/70">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => setChecked(e.target.checked)}
        className="h-4 w-4 accent-cyan-300"
      />

      {label}
    </label>
  );
}

function Slider({ label, value, min, max, step, onChange, format }) {
  return (
    <div className="mb-4">
      <div className="mb-2 flex justify-between text-xs text-white/55">
        <span>{label}</span>
        <b className="text-white/80">{format ? format(value) : value}</b>
      </div>

      <input
        className="w-full accent-cyan-300"
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

function Info({ label, value }) {
  return (
    <div className="rounded-3xl border border-white/10 bg-black/20 p-4 backdrop-blur-xl">
      <div className="text-[11px] uppercase tracking-widest text-white/35">
        {label}
      </div>

      <div className="mt-1 text-sm font-bold text-white/90">{value}</div>
    </div>
  );
}