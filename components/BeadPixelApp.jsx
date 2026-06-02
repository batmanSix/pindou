"use client";

import { useCallback, useRef, useState } from "react";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const toHex = (n) => n.toString(16).padStart(2, "0").toUpperCase();
const rgbToHex = ([r, g, b]) => `#${toHex(r)}${toHex(g)}${toHex(b)}`;
const squaredDistance = (a, b) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function srgbToLinear(value) {
  const normalized = value / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const normalized =
    value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(clamp(normalized, 0, 1) * 255);
}

function rgbToLab([r, g, b]) {
  const linearR = srgbToLinear(r);
  const linearG = srgbToLinear(g);
  const linearB = srgbToLinear(b);
  const x = (linearR * 0.4124564 + linearG * 0.3575761 + linearB * 0.1804375) / 0.95047;
  const y = linearR * 0.2126729 + linearG * 0.7151522 + linearB * 0.072175;
  const z = (linearR * 0.0193339 + linearG * 0.119192 + linearB * 0.9503041) / 1.08883;
  const f = (value) => (value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labToRgb([l, a, b]) {
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const inverse = (value) => {
    const cubed = value ** 3;
    return cubed > 0.008856 ? cubed : (value - 16 / 116) / 7.787;
  };
  const x = inverse(fx) * 0.95047;
  const y = inverse(fy);
  const z = inverse(fz) * 1.08883;
  return [
    linearToSrgb(x * 3.2404542 + y * -1.5371385 + z * -0.4985314),
    linearToSrgb(x * -0.969266 + y * 1.8760108 + z * 0.041556),
    linearToSrgb(x * 0.0556434 + y * -0.2040259 + z * 1.0572252),
  ];
}

function fitDimensions(img, targetWidth) {
  const width = Number(targetWidth);
  const height = Math.max(1, Math.round((img.height / img.width) * width));
  return { width, height };
}

function sampleImage(img, width, height) {
  const offscreen = document.createElement("canvas");
  const offCtx = offscreen.getContext("2d", { willReadFrequently: true });
  offscreen.width = width;
  offscreen.height = height;
  offCtx.drawImage(img, 0, 0, width, height);
  return offCtx.getImageData(0, 0, width, height).data;
}

function sampleCells(img, width, height) {
  const scale = 3;
  const sampleWidth = width * scale;
  const sampleHeight = height * scale;
  const data = sampleImage(img, sampleWidth, sampleHeight);
  const cells = [];

  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const totals = [0, 0, 0];
      let weightTotal = 0;

      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          const sampleX = col * scale + sx;
          const sampleY = row * scale + sy;
          const index = (sampleY * sampleWidth + sampleX) * 4;
          const alpha = data[index + 3] / 255;
          const centerBias =
            1 + (1 - Math.hypot(sx - (scale - 1) / 2, sy - (scale - 1) / 2) / scale) * 0.35;
          const weight = Math.max(0.05, alpha) * centerBias;
          totals[0] += data[index] * weight;
          totals[1] += data[index + 1] * weight;
          totals[2] += data[index + 2] * weight;
          weightTotal += weight;
        }
      }

      const rgb = totals.map((total) => Math.round(total / weightTotal));
      cells.push({ rgb, lab: rgbToLab(rgb) });
    }
  }

  return cells;
}

function seededRandom(seed) {
  let value = seed || 1;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function nearestColorIndex(color, palette) {
  let bestIndex = 0;
  let bestDistance = Infinity;

  for (let i = 0; i < palette.length; i += 1) {
    const candidate = palette[i].lab ?? palette[i];
    const distance = squaredDistance(color, candidate);
    if (distance < bestDistance) {
      bestIndex = i;
      bestDistance = distance;
    }
  }

  return bestIndex;
}

function buildPalette(samples, maxColors) {
  const colorTotal = Math.min(maxColors, samples.length);
  const random = seededRandom(samples.length * 31 + maxColors);
  const centroids = [samples[0].lab.slice()];

  while (centroids.length < colorTotal) {
    const distances = samples.map((sample) =>
      Math.min(...centroids.map((centroid) => squaredDistance(sample.lab, centroid))),
    );
    const totalDistance = distances.reduce((sum, value) => sum + value, 0);
    let target = random() * totalDistance;
    let nextIndex = samples.length - 1;

    for (let i = 0; i < distances.length; i += 1) {
      target -= distances[i];
      if (target <= 0) {
        nextIndex = i;
        break;
      }
    }

    centroids.push(samples[nextIndex].lab.slice());
  }

  for (let iteration = 0; iteration < 12; iteration += 1) {
    const groups = centroids.map(() => ({ total: [0, 0, 0], count: 0 }));

    for (const sample of samples) {
      const index = nearestColorIndex(sample.lab, centroids);
      groups[index].total[0] += sample.lab[0];
      groups[index].total[1] += sample.lab[1];
      groups[index].total[2] += sample.lab[2];
      groups[index].count += 1;
    }

    groups.forEach((group, index) => {
      if (group.count > 0) {
        centroids[index] = group.total.map((value) => value / group.count);
      }
    });
  }

  return centroids.map((lab) => ({ lab, rgb: labToRgb(lab) }));
}

function nearestColor(color, palette) {
  let best = palette[0];
  let bestDistance = Infinity;

  for (const candidate of palette) {
    const distance = squaredDistance(color, candidate.lab);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }

  return best;
}

function quantizeCells(samples, palette, width, height, useDither) {
  const work = samples.map((sample) => sample.lab.slice());
  const cells = [];
  const counts = new Map();
  const distribute = (x, y, error, factor) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const index = y * width + x;
    work[index][0] += error[0] * factor;
    work[index][1] += error[1] * factor;
    work[index][2] += error[2] * factor;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const match = nearestColor(work[index], palette);
      const rgb = match.rgb;
      const hex = rgbToHex(rgb);
      cells[index] = rgb;
      counts.set(hex, (counts.get(hex) ?? 0) + 1);

      if (useDither) {
        const error = [
          work[index][0] - match.lab[0],
          work[index][1] - match.lab[1],
          work[index][2] - match.lab[2],
        ];
        distribute(x + 1, y, error, 7 / 16);
        distribute(x - 1, y + 1, error, 3 / 16);
        distribute(x, y + 1, error, 5 / 16);
        distribute(x + 1, y + 1, error, 1 / 16);
      }
    }
  }

  return { cells, counts };
}

function makePattern(img, gridWidth, maxColors, useDither) {
  const dimensions = fitDimensions(img, gridWidth);
  const samples = sampleCells(img, dimensions.width, dimensions.height);
  const palette = buildPalette(samples, maxColors);
  const { cells, counts } = quantizeCells(
    samples,
    palette,
    dimensions.width,
    dimensions.height,
    useDither,
  );
  const paletteEntries = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex, count], index) => ({
      code: `C${String(index + 1).padStart(2, "0")}`,
      hex,
      count,
    }));
  const colorCodes = new Map(paletteEntries.map((entry) => [entry.hex, entry.code]));

  return { ...dimensions, cells, counts, paletteEntries, colorCodes };
}

function drawPattern(pattern, targetCanvas, mode) {
  const maxGridSize = 3000;
  const cellSize = Math.max(18, Math.floor(maxGridSize / Math.max(pattern.width, pattern.height)));
  const labelLeft = Math.max(58, String(pattern.height).length * 12 + 28);
  const labelTop = Math.max(54, String(pattern.width).length * 12 + 26);
  const labelRight = 22;
  const labelBottom = 28;
  const gridWidth = pattern.width * cellSize;
  const gridHeight = pattern.height * cellSize;
  const renderWidth = gridWidth + labelLeft + labelRight;
  const renderHeight = gridHeight + labelTop + labelBottom;
  const targetCtx = targetCanvas.getContext("2d");

  targetCanvas.width = renderWidth;
  targetCanvas.height = renderHeight;
  targetCtx.clearRect(0, 0, renderWidth, renderHeight);
  targetCtx.fillStyle = "#ffffff";
  targetCtx.fillRect(0, 0, renderWidth, renderHeight);
  targetCtx.fillStyle = "#f3f6f8";
  targetCtx.fillRect(labelLeft, 0, gridWidth, labelTop);
  targetCtx.fillRect(0, labelTop, labelLeft, gridHeight);
  targetCtx.fillStyle = "#202124";
  targetCtx.font = `700 ${Math.max(9, Math.min(13, cellSize * 0.48))}px Arial, sans-serif`;
  targetCtx.textAlign = "center";
  targetCtx.textBaseline = "middle";

  for (let col = 0; col < pattern.width; col += 1) {
    targetCtx.fillText(String(col + 1), labelLeft + col * cellSize + cellSize / 2, labelTop - 16);
  }

  targetCtx.textAlign = "right";
  for (let row = 0; row < pattern.height; row += 1) {
    targetCtx.fillText(String(row + 1), labelLeft - 10, labelTop + row * cellSize + cellSize / 2);
  }

  pattern.cells.forEach((color, index) => {
    const x = labelLeft + (index % pattern.width) * cellSize;
    const y = labelTop + Math.floor(index / pattern.width) * cellSize;
    const hex = rgbToHex(color);
    targetCtx.fillStyle = hex;

    if (mode === "beads") {
      const radius = cellSize * 0.43;
      targetCtx.beginPath();
      targetCtx.arc(x + cellSize / 2, y + cellSize / 2, radius, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.strokeStyle = "rgba(0,0,0,0.11)";
      targetCtx.lineWidth = Math.max(1, cellSize * 0.035);
      targetCtx.stroke();
    } else {
      targetCtx.fillRect(x, y, cellSize, cellSize);
    }

    const brightness = color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114;
    targetCtx.fillStyle = brightness > 150 ? "#111827" : "#ffffff";
    targetCtx.font = `800 ${Math.max(7, Math.min(11, cellSize * 0.42))}px Arial, sans-serif`;
    targetCtx.textAlign = "center";
    targetCtx.textBaseline = "middle";
    targetCtx.fillText(pattern.colorCodes.get(hex) ?? "", x + cellSize / 2, y + cellSize / 2);
  });

  targetCtx.strokeStyle = "rgba(0,0,0,0.08)";
  targetCtx.lineWidth = 1;
  for (let x = labelLeft; x <= labelLeft + gridWidth; x += cellSize) {
    targetCtx.beginPath();
    targetCtx.moveTo(x, labelTop);
    targetCtx.lineTo(x, labelTop + gridHeight);
    targetCtx.stroke();
  }
  for (let y = labelTop; y <= labelTop + gridHeight; y += cellSize) {
    targetCtx.beginPath();
    targetCtx.moveTo(labelLeft, y);
    targetCtx.lineTo(labelLeft + gridWidth, y);
    targetCtx.stroke();
  }

  targetCtx.strokeStyle = "rgba(0,0,0,0.45)";
  targetCtx.lineWidth = 2;
  targetCtx.strokeRect(labelLeft, labelTop, gridWidth, gridHeight);
}

export default function BeadPixelApp() {
  const canvasRef = useRef(null);
  const imageRef = useRef(null);
  const sourceNameRef = useRef("");
  const [gridSize, setGridSize] = useState(64);
  const [colorCount, setColorCount] = useState(16);
  const [renderMode, setRenderMode] = useState("beads");
  const [detailBoost, setDetailBoost] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [fileName, setFileName] = useState("等待上传图片");
  const [pattern, setPattern] = useState(null);
  const [dragging, setDragging] = useState(false);

  const regenerate = useCallback(
    (img = imageRef.current, nextGrid = gridSize, nextColors = colorCount, nextDither = detailBoost) => {
      if (!img || !canvasRef.current) return;
      const nextPattern = makePattern(img, nextGrid, nextColors, nextDither);
      setPattern(nextPattern);
      drawPattern(nextPattern, canvasRef.current, renderMode);
    },
    [colorCount, detailBoost, gridSize, renderMode],
  );

  const loadFile = useCallback(
    (file) => {
      if (!file || !file.type.startsWith("image/")) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          imageRef.current = img;
          sourceNameRef.current = file.name.replace(/\.[^.]+$/, "");
          setFileName(file.name);
          setZoom(1);
          regenerate(img);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    },
    [regenerate],
  );

  const updateGridSize = (value) => {
    const next = Number(value);
    setGridSize(next);
    regenerate(imageRef.current, next, colorCount, detailBoost);
  };

  const updateColorCount = (value) => {
    const next = Number(value);
    setColorCount(next);
    regenerate(imageRef.current, gridSize, next, detailBoost);
  };

  const updateDetailBoost = (checked) => {
    setDetailBoost(checked);
    regenerate(imageRef.current, gridSize, colorCount, checked);
  };

  const updateMode = (mode) => {
    setRenderMode(mode);
    if (pattern && canvasRef.current) drawPattern(pattern, canvasRef.current, mode);
  };

  const reset = () => {
    imageRef.current = null;
    sourceNameRef.current = "";
    setFileName("等待上传图片");
    setPattern(null);
    setZoom(1);
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx && canvasRef.current) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
  };

  const exportPng = () => {
    if (!pattern) return;
    const exportCanvas = document.createElement("canvas");
    drawPattern(pattern, exportCanvas, renderMode);
    const link = document.createElement("a");
    link.download = `${sourceNameRef.current || "bead-pattern"}-${pattern.width}x${pattern.height}.png`;
    link.href = exportCanvas.toDataURL("image/png");
    link.click();
  };

  return (
    <main className="app-shell">
      <section className="workspace">
        <aside className="control-panel" aria-label="拼豆生成设置">
          <div className="brand">
            <div className="brand-mark">豆</div>
            <div>
              <h1>拼豆图案生成器</h1>
              <p>上传图片，本地生成带行号、色号的拼豆图。</p>
            </div>
          </div>

          <label
            className={`dropzone ${dragging ? "dragging" : ""}`}
            htmlFor="imageInput"
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              loadFile(event.dataTransfer.files?.[0]);
            }}
          >
            <input
              id="imageInput"
              type="file"
              accept="image/*"
              onChange={(event) => loadFile(event.target.files?.[0])}
            />
            <span className="drop-icon">+</span>
            <strong>选择图片</strong>
            <small>支持 JPG、PNG、WEBP</small>
          </label>

          <div className="field">
            <div className="field-head">
              <label htmlFor="gridSize">拼豆宽度</label>
              <output>{gridSize}</output>
            </div>
            <input
              id="gridSize"
              type="range"
              min="16"
              max="128"
              value={gridSize}
              step="1"
              onChange={(event) => updateGridSize(event.target.value)}
            />
          </div>

          <div className="field">
            <div className="field-head">
              <label htmlFor="colorCount">颜色数量</label>
              <output>{colorCount}</output>
            </div>
            <input
              id="colorCount"
              type="range"
              min="4"
              max="32"
              value={colorCount}
              step="1"
              onChange={(event) => updateColorCount(event.target.value)}
            />
          </div>

          <div className="field">
            <span className="field-label">显示模式</span>
            <div className="segmented" role="group" aria-label="显示模式">
              <button
                className={`segment ${renderMode === "beads" ? "active" : ""}`}
                type="button"
                onClick={() => updateMode("beads")}
              >
                圆豆
              </button>
              <button
                className={`segment ${renderMode === "blocks" ? "active" : ""}`}
                type="button"
                onClick={() => updateMode("blocks")}
              >
                像素
              </button>
            </div>
          </div>

          <label className="toggle-row" htmlFor="detailBoost">
            <input
              id="detailBoost"
              type="checkbox"
              checked={detailBoost}
              onChange={(event) => updateDetailBoost(event.target.checked)}
            />
            <span>
              <strong>细节增强</strong>
              <small>Lab 感知配色 + 误差扩散</small>
            </span>
          </label>

          <div className="actions">
            <button className="primary-btn" type="button" disabled={!pattern} onClick={exportPng}>
              导出带编号 PNG
            </button>
            <button className="secondary-btn" type="button" disabled={!pattern} onClick={reset}>
              重置
            </button>
          </div>

          <div className="stats" aria-live="polite">
            <div>
              <span>成品尺寸</span>
              <strong>{pattern ? `${pattern.width} x ${pattern.height}` : "-"}</strong>
            </div>
            <div>
              <span>豆子数量</span>
              <strong>{pattern ? pattern.width * pattern.height : "-"}</strong>
            </div>
          </div>
        </aside>

        <section className="preview-panel" aria-label="拼豆预览">
          <div className="preview-topbar">
            <div>
              <h2>预览</h2>
              <p>{fileName}</p>
            </div>
            <div className="zoom-tools">
              <button
                type="button"
                aria-label="缩小"
                disabled={!pattern}
                onClick={() => setZoom((value) => clamp(value - 0.25, 0.5, 2.5))}
              >
                -
              </button>
              <span>{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                aria-label="放大"
                disabled={!pattern}
                onClick={() => setZoom((value) => clamp(value + 0.25, 0.5, 2.5))}
              >
                +
              </button>
            </div>
          </div>

          <div className="canvas-stage">
            <canvas
              ref={canvasRef}
              width="900"
              height="900"
              aria-label="生成后的拼豆图案"
              style={{ transform: `scale(${zoom})` }}
            />
            {!pattern && (
              <div className="empty-state">
                <strong>上传一张图片开始</strong>
                <span>适合头像、宠物、动漫角色、Logo 和简单插画。</span>
              </div>
            )}
          </div>

          <div className="palette-wrap">
            <div className="palette-title">
              <h3>色号清单</h3>
              <span>{pattern ? `${pattern.paletteEntries.length} 色` : "0 色"}</span>
            </div>
            <div className="palette">
              {pattern?.paletteEntries.map((entry) => (
                <div className="swatch" key={entry.code}>
                  <span className="swatch-color" style={{ background: entry.hex }} />
                  <span className="swatch-code">
                    {entry.code} {entry.hex}
                  </span>
                  <span className="swatch-count">{entry.count}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </section>
    </main>
  );
}
