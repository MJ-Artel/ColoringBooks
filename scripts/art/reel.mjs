// Renders a vertical (1080x1920) colouring time-lapse reel of a studio page, using the studio's own engine.
//   node scripts/art/reel.mjs <recipe.json> <out.mp4> [--preview]
// Recipe: { page, title, sub, seed, steps: [ { at: [x, y], look: "crayon", hex: "#..." }, ... ] }
// Each step fills the shape under `at`. --preview writes only the last frame as <out>.png.
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { makeTextures } from '../../color/js/textures.js';
import { findRegions } from '../../color/js/regions.js';
import { Engine } from '../../color/js/engine.js';
import { lookTool } from '../../color/js/brushes.js';

const [recipePath, out, flag] = process.argv.slice(2);
const r = JSON.parse(readFileSync(recipePath, 'utf8'));
const src = new URL(`../../color/pages/${r.page}.png`, import.meta.url).pathname;
const { data: lum, info } = await sharp(src).flatten({ background: '#fff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
let seed = r.seed || 1;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const e = new Engine(W, H, makeTextures(), findRegions(new Uint8Array(lum), W, H), random);
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));

// Frame layout: cream desk, the page as a sheet, a title above and the site below.
const FW = 1080, FH = 1920, SW = 960, SH = Math.round((SW * H) / W), SX = 60, SY = Math.round((FH - SH) / 2) + 40;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const chrome = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${FW}" height="${FH}">
  <rect width="100%" height="100%" fill="#f6efe0"/>
  <rect x="${SX - 3}" y="${SY - 3}" width="${SW + 6}" height="${SH + 6}" rx="14" fill="#161616"/>
  <text x="540" y="${SY - 150}" text-anchor="middle" font-family="Shantell Sans Light" font-weight="800" font-size="76" fill="#161616">${esc(r.title)}</text>
  <text x="540" y="${SY - 70}" text-anchor="middle" font-family="Andika" font-size="40" fill="#4d4d4d">${esc(r.sub)}</text>
  <rect x="300" y="${SY + SH + 70}" width="480" height="86" rx="18" fill="#fcd116" stroke="#161616" stroke-width="5"/>
  <text x="540" y="${SY + SH + 128}" text-anchor="middle" font-family="Shantell Sans Light" font-weight="800" font-size="46" fill="#161616">mjartel.fyi</text>
  <text x="540" y="${SY + SH + 220}" text-anchor="middle" font-family="Andika" font-size="36" fill="#4d4d4d">Colour it free online</text>
</svg>`);
const base = await sharp(chrome).png().toBuffer();

async function frame(path) {
  const px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const a = e.paint[i * 4 + 3] / 255, l = lum[i] / 255;
    px[i * 3] = Math.round((e.paint[i * 4] * a + 255 * (1 - a)) * l);
    px[i * 3 + 1] = Math.round((e.paint[i * 4 + 1] * a + 253 * (1 - a)) * l);
    px[i * 3 + 2] = Math.round((e.paint[i * 4 + 2] * a + 248 * (1 - a)) * l);
  }
  const sheet = await sharp(px, { raw: { width: W, height: H, channels: 3 } }).resize(SW, SH).png().toBuffer();
  await sharp(base).composite([{ input: sheet, left: SX, top: SY }]).png({ compressionLevel: 1 }).toFile(path);
}

if (flag === '--preview') {
  for (const s of r.steps) e.fill(s.at[0], s.at[1], lookTool(s.look || 'crayon'), { rgb: hex(s.hex), pressure: s.pressure ?? 0.9 });
  e.update();
  await frame(out.replace(/\.mp4$/, '') + '.png');
  process.exit(0);
}

const dir = join(tmpdir(), `reel-${process.pid}`);
mkdirSync(dir, { recursive: true });
let n = 0;
const shot = async (times) => {
  const p = join(dir, `f${String(n++).padStart(4, '0')}.png`);
  await frame(p);
  for (let k = 1; k < times; k++) execFileSync('cp', [p, join(dir, `f${String(n++).padStart(4, '0')}.png`)]);
};
await shot(30); // a second of the blank page
const per = Math.max(3, Math.round((r.seconds ?? 12) * 30 / r.steps.length));
for (const s of r.steps) {
  if (!e.fill(s.at[0], s.at[1], lookTool(s.look || 'crayon'), { rgb: hex(s.hex), pressure: s.pressure ?? 0.9 })) console.warn('no shape at', s.at);
  e.update();
  await shot(per);
}
await shot(75); // hold the finished page
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', join(dir, 'f%04d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', out]);
rmSync(dir, { recursive: true, force: true });
console.log(`wrote ${out} (${n} frames)`);
