import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const cardsDir = path.join(__dirname, "cards");
const config = JSON.parse(await fs.readFile(path.join(__dirname, "config.json"), "utf8"));

await fs.mkdir(cardsDir, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Load GitHub Data or Deterministic Sample Data
// ---------------------------------------------------------------------------
let githubData;
try {
  githubData = JSON.parse(await fs.readFile(path.join(__dirname, "data", "github.json"), "utf8"));
} catch {
  githubData = buildSampleData();
}

function buildSampleData() {
  const weeks = [];
  const baseDate = new Date("2026-01-01T00:00:00Z");
  let total = 0;
  for (let w = 0; w < 52; w++) {
    const contributionDays = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(baseDate.getTime() + (w * 7 + d) * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      // Create a 28-day longest streak in weeks 20..23
      const inLongest = w >= 20 && w <= 23;
      const inCurrent = w === 51 && d >= 2;
      const seed = (w * 7 + d) * 13 + 7;
      const count = inLongest ? (seed % 7) + 3 : inCurrent ? (seed % 4) + 2 : seed % 5 === 0 ? 0 : (seed % 6);
      total += count;
      contributionDays.push({ date: iso, contributionCount: count });
    }
    weeks.push({ contributionDays });
  }
  return {
    isSample: true,
    stats: { commits: 420, prs: 28, issues: 15, stars: 34, repos: 24, followers: 19 },
    languages: [
      { name: "TypeScript", size: 54000, color: "#3178C6" },
      { name: "JavaScript", size: 22000, color: "#F1E05A" },
      { name: "Python", size: 14000, color: "#3572A5" },
      { name: "Java", size: 6000, color: "#B07219" },
      { name: "Shell", size: 4000, color: "#89E051" },
    ],
    calendar: {
      totalContributions: total,
      weeks,
      longestStreak: { count: 28, start: weeks[20].contributionDays[0].date, end: weeks[23].contributionDays[6].date },
      currentStreak: { count: 5, start: weeks[51].contributionDays[2].date, end: weeks[51].contributionDays[6].date },
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Font Loader & Subsetter (JetBrains Mono)
// ---------------------------------------------------------------------------
let masterFontBuffer = null;
async function getMasterFont() {
  if (masterFontBuffer) return masterFontBuffer;
  const localFontPath = path.join(__dirname, "fonts", "JetBrainsMono-Regular.ttf");
  try {
    masterFontBuffer = await fs.readFile(localFontPath);
    return masterFontBuffer;
  } catch {
    const url =
      "https://raw.githubusercontent.com/JetBrains/JetBrainsMono/master/fonts/ttf/JetBrainsMono-Regular.ttf";
    const res = await fetch(url);
    if (!res.ok) throw new Error("Failed to download JetBrains Mono font.");
    masterFontBuffer = Buffer.from(await res.arrayBuffer());
    await fs.mkdir(path.dirname(localFontPath), { recursive: true });
    await fs.writeFile(localFontPath, masterFontBuffer);
    return masterFontBuffer;
  }
}

async function embedFontCSS(text) {
  const uniqueChars = Array.from(new Set(text + " 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz:.-/()>_•")).join("");
  const fontBuf = await getMasterFont();
  const subset = await subsetFont(fontBuf, uniqueChars, { targetFormat: "woff2" });
  const b64 = subset.toString("base64");
  return `@font-face {
    font-family: 'JetBrains Mono';
    src: url(data:font/woff2;base64,${b64}) format('woff2');
    font-weight: 400 700;
    font-style: normal;
  }`;
}

// ---------------------------------------------------------------------------
// 3. Avatar 40x40 Face Quantizer via Sharp
// ---------------------------------------------------------------------------
async function extractAvatarGrid() {
  const avatarPath = path.join(rootDir, config.avatar);
  try {
    const img = sharp(avatarPath);
    const meta = await img.metadata();
    // Crop tightly around upper center face region
    const size = Math.min(meta.width, Math.floor(meta.height * 0.58));
    const left = Math.max(0, Math.floor((meta.width - size) / 2));
    const top = Math.max(0, Math.floor(meta.height * 0.04));

    const { data } = await img
      .extract({ left, top, width: size, height: size })
      .resize(40, 40, { fit: "cover" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Sample corner pixels to detect plain studio background color
    const bgSamples = [
      [data[0], data[1], data[2]],
      [data[39 * 3], data[39 * 3 + 1], data[39 * 3 + 2]],
    ];
    const bgR = (bgSamples[0][0] + bgSamples[1][0]) / 2;
    const bgG = (bgSamples[0][1] + bgSamples[1][1]) / 2;
    const bgB = (bgSamples[0][2] + bgSamples[1][2]) / 2;

    const grid = [];
    for (let y = 0; y < 40; y++) {
      const row = [];
      for (let x = 0; x < 40; x++) {
        const i = (y * 40 + x) * 3;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        // Euclidean color distance from studio background
        const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
        if (dist < 68) {
          row.push(0); // Empty background square
        } else {
          // Luminance (0 = dark hair/suit, 1 = bright skin highlight)
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          // Map to 1..7 shade index (1 = brightest highlight, 7 = darkest shadow)
          const shade = Math.min(7, Math.max(1, Math.round((1 - lum) * 6) + 1));
          row.push(shade);
        }
      }
      grid.push(row);
    }
    return grid;
  } catch {
    // Fallback stylized geometric portrait silhouette if image isn't placed yet
    const grid = [];
    for (let y = 0; y < 40; y++) {
      const row = [];
      for (let x = 0; x < 40; x++) {
        const dx = (x - 19.5) / 11;
        const dy = (y - 18) / 14;
        const d = dx * dx + dy * dy;
        if (d > 1.15) row.push(0);
        else if (y < 12) row.push(7);
        else if (d > 0.85) row.push(5);
        else row.push(((x + y) % 3) + 2);
      }
      grid.push(row);
    }
    return grid;
  }
}

// ---------------------------------------------------------------------------
// 4. 5x7 Pixel Font Bitmaps for Header Name
// ---------------------------------------------------------------------------
const PIXEL_FONT = {
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  " ": ["000", "000", "000", "000", "000", "000", "000"],
};

function renderPixelNameGrid(name) {
  const upper = name.toUpperCase();
  const cols = [];
  for (const ch of upper) {
    const glyph = PIXEL_FONT[ch] || PIXEL_FONT[" "];
    const w = glyph[0].length;
    for (let x = 0; x < w; x++) {
      const col = [];
      for (let y = 0; y < 7; y++) col.push(glyph[y][x] === "1");
      cols.push(col);
    }
    cols.push([false, false, false, false, false, false, false]);
  }
  return cols;
}

// ---------------------------------------------------------------------------
// 5. Simple-Icons Helper with Clean Fallback Line Icons
// ---------------------------------------------------------------------------
function getTechIcon(name) {
  const slugMap = {
    TypeScript: "siTypescript",
    JavaScript: "siJavascript",
    Python: "siPython",
    Java: "siOpenjdk",
    React: "siReact",
    "Next.js": "siNextdotjs",
    "React Native": "siReact",
    Expo: "siExpo",
    "Node.js": "siNodedotjs",
    "Tailwind CSS": "siTailwindcss",
    Supabase: "siSupabase",
    PostgreSQL: "siPostgresql",
    Prisma: "siPrisma",
    Git: "siGit",
    Docker: "siDocker",
    Linux: "siLinux",
    instagram: "siInstagram",
    github: "siGithub",
    linkedin: "siLinkedin",
    whatsapp: "siWhatsapp",
  };
  const key = slugMap[name];
  const icon = key ? simpleIcons[key] : null;
  if (icon && icon.path) {
    return `<path d="${icon.path}" fill="currentColor"/>`;
  }
  // Crisp geometric line icon fallback if simple-icons lacks an entry
  return `<rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 9l3 3-3 3M13 15h3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`;
}

// ---------------------------------------------------------------------------
// 6. Color Helpers & SVG Shell Wrapper
// ---------------------------------------------------------------------------
function hexMix(hex1, hex2, t) {
  const p = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const [r1, g1, b1] = p(hex1);
  const [r2, g2, b2] = p(hex2);
  const r = Math.round(r1 + (r2 - r1) * t).toString(16).padStart(2, "0");
  const g = Math.round(g1 + (g2 - g1) * t).toString(16).padStart(2, "0");
  const b = Math.round(b1 + (b2 - b1) * t).toString(16).padStart(2, "0");
  return `#${r}${g}${b}`;
}

function get7AvatarShades(mode) {
  const sq = config.theme[mode].squares;
  // 7 shades from subtle tint to full accent; flipped luminance order between light and dark
  const base7 = [
    sq[1],
    hexMix(sq[1], sq[2], 0.5),
    sq[2],
    hexMix(sq[2], sq[3], 0.5),
    sq[3],
    hexMix(sq[3], sq[4], 0.5),
    sq[4],
  ];
  return mode === "light" ? base7 : [...base7].reverse();
}

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sampleBadge(mode, x, y) {
  if (!githubData.isSample) return "";
  const t = config.theme[mode];
  return `
    <g transform="translate(${x}, ${y})">
      <rect x="0" y="0" width="96" height="22" rx="4" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1"/>
      <text x="48" y="15" font-size="11" fill="${t.secondaryText}" text-anchor="middle">Sample data</text>
    </g>
  `;
}

async function wrapSvg({ width, height, mode, usedText, css, body }) {
  const t = config.theme[mode];
  const fontCss = await embedFontCSS(usedText);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">
  <style>
    ${fontCss}
    text { font-family: 'JetBrains Mono', monospace; }
    ${css}
    @media (prefers-reduced-motion: reduce) {
      * {
        animation: none !important;
        opacity: 1 !important;
        transform: none !important;
        stroke-dashoffset: 0 !important;
      }
    }
  </style>
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>
  ${body}
</svg>`;
}

// ---------------------------------------------------------------------------
// CARD 1: Header (1280 x 420)
// ---------------------------------------------------------------------------
async function renderHeader(mode, avatarGrid) {
  const t = config.theme[mode];
  const shades = get7AvatarShades(mode);
  const nameCols = renderPixelNameGrid(config.name);

  // Left: 40x40 face mosaic
  let faceRects = "";
  const cell = 8;
  const gap = 1.5;
  const startX = 36;
  const startY = 26;

  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const shadeIdx = avatarGrid[y][x];
      const fill = shadeIdx === 0 ? t.squares[0] : shades[shadeIdx - 1];
      const delay = ((x + y) * 0.015).toFixed(3);
      faceRects += `<rect class="sq" style="animation-delay:${delay}s" x="${(startX + x * (cell + gap)).toFixed(1)}" y="${(startY + y * (cell + gap)).toFixed(1)}" width="${cell}" height="${cell}" rx="2" fill="${fill}"/>`;
    }
  }

  // Right: 5x7 Pixel Name on Contribution Grid
  const gridCols = Math.max(nameCols.length + 2, 74);
  const gridRows = 11;
  const pCell = 9;
  const pGap = 2;
  const pStartX = 445;
  const pStartY = 66;
  let nameGridRects = "";

  for (let c = 0; c < gridCols; c++) {
    for (let r = 0; r < gridRows; r++) {
      const nameColIdx = c - 1;
      const nameRowIdx = r - 2;
      const isLetter =
        nameColIdx >= 0 &&
        nameColIdx < nameCols.length &&
        nameRowIdx >= 0 &&
        nameRowIdx < 7 &&
        nameCols[nameColIdx][nameRowIdx];

      const randShade = t.squares[(c * 3 + r * 5) % 3];
      const sweepDelay = (c * 0.025).toFixed(3);
      const x = pStartX + c * (pCell + pGap);
      const y = pStartY + r * (pCell + pGap);

      if (isLetter) {
        nameGridRects += `
          <rect x="${x}" y="${y}" width="${pCell}" height="${pCell}" rx="2" fill="${randShade}"/>
          <rect class="letter-sq" style="--d:${sweepDelay}s" x="${x}" y="${y}" width="${pCell}" height="${pCell}" rx="2" fill="${t.squares[3]}"/>
          <rect class="sweep-sq" style="--d:${sweepDelay}s" x="${x}" y="${y}" width="${pCell}" height="${pCell}" rx="2" fill="${t.squares[4]}"/>
        `;
      } else {
        nameGridRects += `<rect class="bg-sq" style="animation-delay:${sweepDelay}s" x="${x}" y="${y}" width="${pCell}" height="${pCell}" rx="2" fill="${randShade}"/>`;
      }
    }
  }

  const css = `
    .sq { animation: popBuild 12s infinite ease-in-out; }
    .letter-sq { animation: letterReveal 12s infinite ease-in-out; animation-delay: var(--d); }
    .sweep-sq { animation: lightSweep 12s infinite ease-in-out; animation-delay: var(--d); }
    @keyframes popBuild {
      0%, 84%, 100% { opacity: 1; }
      88%, 92% { opacity: 0.15; }
    }
    @keyframes letterReveal {
      0%, 80%, 100% { opacity: 1; }
      86%, 91% { opacity: 0; }
    }
    @keyframes lightSweep {
      0%, 14%, 26%, 100% { opacity: 0; }
      19% { opacity: 0.95; }
    }
  `;

  const body = `
    ${faceRects}
    ${nameGridRects}
    <text x="445" y="248" font-size="24" font-weight="700" fill="${t.text}">${esc(config.role)}</text>
    <g transform="translate(445, 276)">
      <rect x="0" y="2" width="14" height="14" rx="3" fill="${t.squares[3]}"/>
      <text x="24" y="14" font-size="18" fill="${t.secondaryText}">${esc(config.location)} · @${esc(config.username)}</text>
    </g>
    <g transform="translate(445, 336)">
      <text x="0" y="14" font-size="13" fill="${t.secondaryText}">Less</text>
      ${t.squares.map((c, i) => `<rect x="${44 + i * 20}" y="2" width="14" height="14" rx="3" fill="${c}"/>`).join("")}
      <text x="150" y="14" font-size="13" fill="${t.secondaryText}">More</text>
    </g>
  `;

  return wrapSvg({
    width: 1280,
    height: 420,
    mode,
    usedText: `${config.role}${config.location}${config.username}LessMore`,
    css,
    body,
  });
}

// ---------------------------------------------------------------------------
// CARD 2: About — git log --graph (1280 x 300)
// ---------------------------------------------------------------------------
async function renderAbout(mode) {
  const t = config.theme[mode];
  let rows = "";
  let allText = "$ git log --graph --oneline (HEAD -> main)";

  config.commits.forEach((c, i) => {
    const hash = crypto.createHash("sha1").update(c.message).digest("hex").slice(0, 7);
    const y = 92 + i * 48;
    const delay = (i * 0.35).toFixed(2);
    const isHead = i === 0;
    allText += hash + c.message + c.date;

    rows += `
      <g class="commit-row" style="animation-delay:${delay}s">
        <rect x="44" y="${y - 11}" width="14" height="14" rx="3" fill="${isHead ? t.squares[4] : t.squares[3]}"/>
        <text x="74" y="${y}" font-size="15" font-weight="700" fill="${t.squares[3]}">${hash}</text>
        ${isHead ? `<text x="148" y="${y}" font-size="14" font-weight="700" fill="${t.squares[4]}">(HEAD -&gt; main)</text>` : ""}
        <text x="${isHead ? 286 : 148}" y="${y}" font-size="15" fill="${t.text}">${esc(c.message)}</text>
        <text x="1236" y="${y}" font-size="14" fill="${t.secondaryText}" text-anchor="end">${esc(c.date)}</text>
      </g>
    `;
  });

  const css = `
    .branch-line {
      stroke-dasharray: 200;
      animation: drawBranch 12s infinite ease-in-out;
    }
    .commit-row {
      animation: commitPop 12s infinite ease-in-out;
    }
    @keyframes drawBranch {
      0%, 82%, 100% { stroke-dashoffset: 0; }
      88%, 92% { stroke-dashoffset: 200; }
    }
    @keyframes commitPop {
      0%, 82%, 100% { opacity: 1; transform: translateX(0); }
      88%, 92% { opacity: 0; transform: translateX(-8px); }
    }
  `;

  const body = `
    <text x="36" y="44" font-size="16" font-weight="700" fill="${t.secondaryText}">$ git log --graph --oneline</text>
    <line class="branch-line" x1="51" y1="88" x2="51" y2="240" stroke="${t.squares[2]}" stroke-width="3" stroke-linecap="round"/>
    ${rows}
  `;

  return wrapSvg({ width: 1280, height: 290, mode, usedText: allText, css, body });
}

// ---------------------------------------------------------------------------
// CARD 3: Stack — 8 square tiles per row (1280 x 350)
// ---------------------------------------------------------------------------
async function renderStack(mode) {
  const t = config.theme[mode];
  const cols = 8;
  const tileW = 140;
  const tileH = 112;
  const gapX = 12;
  const gapY = 14;
  const startX = 38;
  const startY = 74;

  let tiles = "";
  let allText = "TECH STACK";

  config.stack.forEach((tech, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = startX + c * (tileW + gapX);
    const y = startY + r * (tileH + gapY);
    const delay = (idx * 0.08).toFixed(2);
    allText += tech;

    tiles += `
      <g class="tile" style="animation-delay:${delay}s; transform-origin:${x + tileW / 2}px ${y + tileH / 2}px">
        <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="8" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1.5"/>
        <g transform="translate(${x + tileW / 2 - 16}, ${y + 22}) scale(1.35)" color="${t.squares[3]}">
          ${getTechIcon(tech)}
        </g>
        <text x="${x + tileW / 2}" y="${y + 88}" font-size="14" font-weight="600" fill="${t.text}" text-anchor="middle">${esc(tech)}</text>
      </g>
    `;
  });

  const css = `
    .tile { animation: flipTile 12s infinite ease-in-out; }
    @keyframes flipTile {
      0%, 82%, 100% { opacity: 1; transform: scaleX(1); }
      88%, 92% { opacity: 0; transform: scaleX(0.1); }
    }
  `;

  const body = `
    <rect x="38" y="30" width="14" height="14" rx="3" fill="${t.squares[3]}"/>
    <text x="62" y="42" font-size="16" font-weight="700" fill="${t.secondaryText}">TECH STACK</text>
    ${tiles}
  `;

  return wrapSvg({ width: 1280, height: 340, mode, usedText: allText, css, body });
}

// ---------------------------------------------------------------------------
// CARD 4: Stats — Half width (630 x 320), log-scale stacked block towers
// ---------------------------------------------------------------------------
async function renderStats(mode) {
  const t = config.theme[mode];
  const s = githubData.stats;
  const metrics = [
    { label: "Commits", value: s.commits },
    { label: "PRs", value: s.prs },
    { label: "Issues", value: s.issues },
    { label: "Stars", value: s.stars },
    { label: "Repos", value: s.repos },
  ];

  const maxBlocks = 10;
  const blockW = 68;
  const blockH = 14;
  const blockGap = 4;
  const baseY = 256;
  const startX = 62;
  const colGap = 108;

  let towers = "";
  let allText = "GITHUB STATS Sample data";

  metrics.forEach((m, idx) => {
    allText += m.label + String(m.value);
    const x = startX + idx * colGap;
    // Log10 scale so small numbers still visibly stack
    const blocks = m.value <= 0 ? 1 : Math.min(maxBlocks, Math.max(2, Math.round(Math.log10(m.value + 1) * 3.6)));

    for (let b = 0; b < blocks; b++) {
      const y = baseY - (b + 1) * (blockH + blockGap);
      const shadeIdx = Math.min(4, Math.floor((b / maxBlocks) * 4) + 1);
      const delay = (idx * 0.15 + b * 0.06).toFixed(2);
      towers += `<rect class="drop-block" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="3" fill="${t.squares[shadeIdx]}"/>`;
    }

    const topY = baseY - blocks * (blockH + blockGap) - 10;
    const topDelay = (idx * 0.15 + blocks * 0.06).toFixed(2);
    towers += `
      <text class="drop-block" style="animation-delay:${topDelay}s" x="${x + blockW / 2}" y="${topY}" font-size="16" font-weight="700" fill="${t.text}" text-anchor="middle">${m.value}</text>
      <text x="${x + blockW / 2}" y="284" font-size="14" fill="${t.secondaryText}" text-anchor="middle">${m.label}</text>
    `;
  });

  const css = `
    .drop-block { animation: dropIn 11s infinite ease-in-out; }
    @keyframes dropIn {
      0%, 82%, 100% { opacity: 1; transform: translateY(0); }
      88%, 92% { opacity: 0; transform: translateY(-18px); }
    }
  `;

  const body = `
    <rect x="32" y="28" width="14" height="14" rx="3" fill="${t.squares[3]}"/>
    <text x="56" y="40" font-size="16" font-weight="700" fill="${t.secondaryText}">GITHUB STATS</text>
    ${sampleBadge(mode, 502, 22)}
    ${towers}
  `;

  return wrapSvg({ width: 630, height: 320, mode, usedText: allText, css, body });
}

// ---------------------------------------------------------------------------
// CARD 5: Languages — Half width (630 x 320), 10x10 waffle grid
// ---------------------------------------------------------------------------
async function renderLanguages(mode) {
  const t = config.theme[mode];
  const langs = githubData.languages.slice(0, 5);
  const totalSize = langs.reduce((acc, l) => acc + l.size, 0) || 1;

  // Allocate exact 100 squares
  const shares = langs.map((l) => ({
    name: l.name,
    pct: Math.round((l.size / totalSize) * 100),
  }));
  const diff = 100 - shares.reduce((a, b) => a + b.pct, 0);
  if (shares.length > 0) shares[0].pct += diff;

  const palette = [t.squares[4], t.squares[3], t.squares[2], t.squares[1], t.squares[0]];
  const cellColors = [];
  shares.forEach((s, idx) => {
    for (let i = 0; i < s.pct; i++) cellColors.push(palette[idx % palette.length]);
  });
  while (cellColors.length < 100) cellColors.push(t.squares[0]);

  let grid = "";
  const cell = 17;
  const gap = 4;
  const gx = 36;
  const gy = 74;

  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const delay = (i * 0.014).toFixed(3);
    grid += `<rect class="waffle-sq" style="animation-delay:${delay}s" x="${gx + c * (cell + gap)}" y="${gy + r * (cell + gap)}" width="${cell}" height="${cell}" rx="3" fill="${cellColors[i]}"/>`;
  }

  let legend = "";
  let allText = "LANGUAGES Sample data %";
  shares.forEach((s, idx) => {
    allText += s.name + String(s.pct);
    const ly = 96 + idx * 38;
    legend += `
      <rect x="284" y="${ly - 13}" width="16" height="16" rx="4" fill="${palette[idx % palette.length]}" stroke="${t.border}" stroke-width="1"/>
      <text x="312" y="${ly}" font-size="15" font-weight="600" fill="${t.text}">${esc(s.name)}</text>
      <text x="592" y="${ly}" font-size="15" fill="${t.secondaryText}" text-anchor="end">${s.pct}%</text>
    `;
  });

  const css = `
    .waffle-sq { animation: fillSquare 12s infinite ease-in-out; }
    @keyframes fillSquare {
      0%, 82%, 100% { opacity: 1; transform: scale(1); }
      88%, 92% { opacity: 0.1; transform: scale(0.6); }
    }
  `;

  const body = `
    <rect x="32" y="28" width="14" height="14" rx="3" fill="${t.squares[3]}"/>
    <text x="56" y="40" font-size="16" font-weight="700" fill="${t.secondaryText}">LANGUAGES</text>
    ${sampleBadge(mode, 502, 22)}
    ${grid}
    ${legend}
  `;

  return wrapSvg({ width: 630, height: 320, mode, usedText: allText, css, body });
}

// ---------------------------------------------------------------------------
// CARD 6: Streak — Full width (1280 x 260)
// ---------------------------------------------------------------------------
async function renderStreak(mode) {
  const t = config.theme[mode];
  const cal = githubData.calendar;
  const weeks = cal.weeks.slice(-52);

  const cell = 11;
  const gap = 3;
  const startX = 36;
  const startY = 82;

  let cells = "";
  let streakStep = 0;

  weeks.forEach((w, wi) => {
    w.contributionDays.forEach((d, di) => {
      const cnt = d.contributionCount;
      let shade = t.squares[0];
      if (cnt >= 8) shade = t.squares[4];
      else if (cnt >= 5) shade = t.squares[3];
      else if (cnt >= 2) shade = t.squares[2];
      else if (cnt >= 1) shade = t.squares[1];

      const inLongest =
        cal.longestStreak.start &&
        d.date >= cal.longestStreak.start &&
        d.date <= cal.longestStreak.end;

      const x = startX + wi * (cell + gap);
      const y = startY + di * (cell + gap);

      if (inLongest) {
        const delay = (streakStep * 0.04).toFixed(2);
        streakStep++;
        cells += `
          <rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${shade}"/>
          <rect class="streak-hi" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${t.squares[4]}"/>
        `;
      } else {
        cells += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${shade}"/>`;
      }
    });
  });

  const statsX = 795;
  const allText = `CONTRIBUTIONS & STREAK Total Current Streak Longest Streak ${cal.totalContributions} ${cal.currentStreak.count} ${cal.longestStreak.count} days ${cal.longestStreak.start} ${cal.longestStreak.end} ${cal.currentStreak.start} ${cal.currentStreak.end} Sample data`;

  const css = `
    .streak-hi { animation: streakGlow 13s infinite ease-in-out; }
    @keyframes streakGlow {
      0%, 82%, 100% { opacity: 1; }
      88%, 92% { opacity: 0; }
    }
  `;

  const body = `
    <rect x="36" y="30" width="14" height="14" rx="3" fill="${t.squares[3]}"/>
    <text x="60" y="42" font-size="16" font-weight="700" fill="${t.secondaryText}">CONTRIBUTIONS &amp; STREAK</text>
    ${sampleBadge(mode, 1148, 24)}
    ${cells}
    <line x1="772" y1="74" x2="772" y2="210" stroke="${t.border}" stroke-width="2"/>

    <text x="${statsX}" y="98" font-size="14" fill="${t.secondaryText}">Total Contributions</text>
    <text x="${statsX}" y="128" font-size="28" font-weight="700" fill="${t.text}">${cal.totalContributions}</text>

    <text x="${statsX}" y="166" font-size="14" fill="${t.secondaryText}">Current Streak</text>
    <text x="${statsX}" y="194" font-size="22" font-weight="700" fill="${t.text}">${cal.currentStreak.count} days</text>
    <text x="${statsX}" y="214" font-size="12" fill="${t.secondaryText}">${esc(cal.currentStreak.start || "—")} → ${esc(cal.currentStreak.end || "—")}</text>

    <text x="1030" y="98" font-size="14" fill="${t.secondaryText}">Longest Streak</text>
    <text x="1030" y="128" font-size="28" font-weight="700" fill="${t.squares[4]}">${cal.longestStreak.count} days</text>
    <text x="1030" y="150" font-size="12" fill="${t.secondaryText}">${esc(cal.longestStreak.start || "—")} → ${esc(cal.longestStreak.end || "—")}</text>
  `;

  return wrapSvg({ width: 1280, height: 250, mode, usedText: allText, css, body });
}

// ---------------------------------------------------------------------------
// CARD 7A: Projects Heading Card (1280 x 72)
// ---------------------------------------------------------------------------
async function renderProjectsHeader(mode) {
  const t = config.theme[mode];
  const squares = Array.from({ length: 12 })
    .map((_, i) => `<rect class="hdr-sq" style="animation-delay:${(i * 0.08).toFixed(2)}s" x="${1040 + i * 17}" y="29" width="12" height="12" rx="2.5" fill="${t.squares[i % 5]}"/>`)
    .join("");

  const css = `
    .hdr-sq { animation: pulseSq 10s infinite ease-in-out; }
    @keyframes pulseSq {
      0%, 80%, 100% { opacity: 1; }
      88% { opacity: 0.2; }
    }
  `;

  const body = `
    <rect x="36" y="28" width="16" height="16" rx="4" fill="${t.squares[3]}"/>
    <text x="64" y="42" font-size="18" font-weight="700" fill="${t.text}">FEATURED PROJECTS</text>
    ${squares}
  `;

  return wrapSvg({ width: 1280, height: 72, mode, usedText: "FEATURED PROJECTS", css, body });
}

// ---------------------------------------------------------------------------
// CARD 7B: Individual Project Card — Half width (630 x 210)
// ---------------------------------------------------------------------------
function wrapLines(text, maxChars) {
  const words = text.split(" ");
  const lines = [];
  let current = "";
  for (const w of words) {
    if ((current + " " + w).trim().length <= maxChars) {
      current = (current + " " + w).trim();
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

async function renderProjectCard(mode, proj, index) {
  const t = config.theme[mode];
  const descLines = wrapLines(proj.description, 56);
  const allText = `${proj.name}${proj.description}${proj.language}${proj.tags.join("")}`;

  let tagX = 185;
  const tagBadges = proj.tags
    .map((tag, ti) => {
      const w = tag.length * 9 + 20;
      const delay = (index * 0.2 + ti * 0.1).toFixed(2);
      const badge = `
        <g class="proj-el" style="animation-delay:${delay}s">
          <rect x="${tagX}" y="158" width="${w}" height="24" rx="5" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1"/>
          <text x="${tagX + w / 2}" y="174" font-size="12" fill="${t.secondaryText}" text-anchor="middle">${esc(tag)}</text>
        </g>
      `;
      tagX += w + 10;
      return badge;
    })
    .join("");

  const css = `
    .proj-el { animation: cardPop 11s infinite ease-in-out; }
    @keyframes cardPop {
      0%, 82%, 100% { opacity: 1; transform: translateY(0); }
      88%, 92% { opacity: 0.15; transform: translateY(6px); }
    }
  `;

  const body = `
    <g class="proj-el" style="animation-delay:${(index * 0.15).toFixed(2)}s">
      <rect x="28" y="28" width="16" height="16" rx="4" fill="${t.squares[3]}"/>
      <text x="54" y="42" font-size="19" font-weight="700" fill="${t.text}">${esc(proj.name)}</text>
      <text x="602" y="42" font-size="16" fill="${t.secondaryText}" text-anchor="end">↗</text>

      ${descLines
        .map(
          (line, li) =>
            `<text x="28" y="${78 + li * 22}" font-size="14" fill="${t.secondaryText}">${esc(line)}</text>`
        )
        .join("")}

      <rect x="28" y="163" width="12" height="12" rx="3" fill="${t.squares[4]}"/>
      <text x="48" y="174" font-size="13" font-weight="600" fill="${t.text}">${esc(proj.language)}</text>
      ${tagBadges}
    </g>
  `;

  return wrapSvg({ width: 630, height: 206, mode, usedText: allText + "↗", css, body });
}

// ---------------------------------------------------------------------------
// CARD 8: Link Button Card (300 x 68)
// ---------------------------------------------------------------------------
async function renderLinkButton(mode, key, idx) {
  const t = config.theme[mode];
  const labels = {
    instagram: "Instagram",
    github: "GitHub",
    linkedin: "LinkedIn",
    whatsapp: "WhatsApp",
  };
  const label = labels[key] || key;
  const delay = (idx * 0.14).toFixed(2);

  const css = `
    .btn-anim { animation: btnPop 10s infinite ease-in-out; animation-delay: ${delay}s; }
    @keyframes btnPop {
      0%, 82%, 100% { opacity: 1; }
      88%, 92% { opacity: 0.2; }
    }
  `;

  const body = `
    <g class="btn-anim">
      <rect x="18" y="16" width="36" height="36" rx="8" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1"/>
      <g transform="translate(26, 24) scale(0.84)" color="${t.squares[3]}">
        ${getTechIcon(key)}
      </g>
      <text x="68" y="40" font-size="16" font-weight="700" fill="${t.text}">${esc(label)}</text>
      <text x="278" y="40" font-size="15" fill="${t.secondaryText}" text-anchor="end">→</text>
    </g>
  `;

  return wrapSvg({ width: 300, height: 68, mode, usedText: label + "→", css, body });
}

// ---------------------------------------------------------------------------
// CARD 9: Footer (1280 x 88)
// ---------------------------------------------------------------------------
async function renderFooter(mode) {
  const t = config.theme[mode];
  const totalSquares = 32;
  const startX = 310;
  let bar = "";

  for (let i = 0; i < totalSquares; i++) {
    const delay = (i * 0.05).toFixed(2);
    const shade = t.squares[Math.min(4, Math.floor((i / totalSquares) * 4) + 1)];
    bar += `
      <rect x="${startX + i * 21}" y="36" width="15" height="15" rx="3" fill="${t.squares[0]}"/>
      <rect class="bar-sq" style="animation-delay:${delay}s" x="${startX + i * 21}" y="36" width="15" height="15" rx="3" fill="${shade}"/>
    `;
  }

  const css = `
    .bar-sq { animation: fillBar 11s infinite ease-in-out; }
    .done-txt { animation: showDone 11s infinite ease-in-out; }
    @keyframes fillBar {
      0%, 82%, 100% { opacity: 1; }
      88%, 92% { opacity: 0; }
    }
    @keyframes showDone {
      0%, 15%, 82%, 100% { opacity: 1; }
      86%, 94% { opacity: 0.2; }
    }
  `;

  const body = `
    <text x="36" y="49" font-size="16" font-weight="700" fill="${t.text}">$ git push origin main</text>
    ${bar}
    <text class="done-txt" x="1244" y="49" font-size="15" font-weight="600" fill="${t.secondaryText}" text-anchor="end">Everything up-to-date</text>
  `;

  return wrapSvg({
    width: 1280,
    height: 88,
    mode,
    usedText: "$ git push origin main Everything up-to-date",
    css,
    body,
  });
}

// ---------------------------------------------------------------------------
// 7. Render All Cards (Light & Dark) + Generate README.md
// ---------------------------------------------------------------------------
const avatarGrid = await extractAvatarGrid();

for (const mode of ["light", "dark"]) {
  await fs.writeFile(path.join(cardsDir, `header-${mode}.svg`), await renderHeader(mode, avatarGrid));
  await fs.writeFile(path.join(cardsDir, `about-${mode}.svg`), await renderAbout(mode));
  await fs.writeFile(path.join(cardsDir, `stack-${mode}.svg`), await renderStack(mode));
  await fs.writeFile(path.join(cardsDir, `stats-${mode}.svg`), await renderStats(mode));
  await fs.writeFile(path.join(cardsDir, `languages-${mode}.svg`), await renderLanguages(mode));
  await fs.writeFile(path.join(cardsDir, `streak-${mode}.svg`), await renderStreak(mode));
  await fs.writeFile(path.join(cardsDir, `projects-header-${mode}.svg`), await renderProjectsHeader(mode));

  for (let i = 0; i < config.projects.length; i++) {
    await fs.writeFile(
      path.join(cardsDir, `project-${i + 1}-${mode}.svg`),
      await renderProjectCard(mode, config.projects[i], i)
    );
  }

  for (const [idx, key] of Object.keys(config.links).entries()) {
    await fs.writeFile(
      path.join(cardsDir, `link-${key}-${mode}.svg`),
      await renderLinkButton(mode, key, idx)
    );
  }

  await fs.writeFile(path.join(cardsDir, `footer-${mode}.svg`), await renderFooter(mode));
}

function pictureTag(name, alt, width) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${name}-dark.svg"><img src="./profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${width}"></picture>`;
}

const projectPairs = [];
for (let i = 0; i < config.projects.length; i += 2) {
  const p1 = config.projects[i];
  const p2 = config.projects[i + 1];
  let row = `<a href="${esc(p1.link)}">${pictureTag(`project-${i + 1}`, `${p1.name} — ${p1.description}`, "49%")}</a>`;
  if (p2) {
    row += ` <a href="${esc(p2.link)}">${pictureTag(`project-${i + 2}`, `${p2.name} — ${p2.description}`, "49%")}</a>`;
  }
  projectPairs.push(`<p align="center">\n  ${row}\n</p>`);
}

const linkButtons = Object.entries(config.links)
  .map(([key, url]) => `<a href="${esc(url)}">${pictureTag(`link-${key}`, `${config.name} on ${key}`, "23%")}</a>`)
  .join("\n  ");

const readme = `<p align="center">
  ${pictureTag("header", `${config.name} — ${config.role} in ${config.location}`, "100%")}
</p>

<p align="center">
  ${pictureTag("about", `About ${config.name} formatted as a git commit graph`, "100%")}
</p>

<p align="center">
  ${pictureTag("stack", `Technology stack: ${config.stack.join(", ")}`, "100%")}
</p>

<p align="center">
  ${pictureTag("stats", `GitHub statistics for @${config.username}`, "49%")}
  ${pictureTag("languages", `Top programming languages for @${config.username}`, "49%")}
</p>

<p align="center">
  ${pictureTag("streak", `Contribution calendar and streak statistics for @${config.username}`, "100%")}
</p>

<p align="center">
  ${pictureTag("projects-header", "Featured Projects heading", "100%")}
</p>

${projectPairs.join("\n\n")}

<p align="center">
  ${linkButtons}
</p>

<p align="center">
  ${pictureTag("footer", "git push origin main — Everything up-to-date", "100%")}
</p>
`;

await fs.writeFile(path.join(rootDir, "README.md"), readme);
console.log("Successfully rendered all SVG cards (light & dark) and generated README.md.");