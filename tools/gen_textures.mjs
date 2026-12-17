// BLÖCK CHAOS – prozedurale Textur-Bäcker (keine externen Abhängigkeiten nötig).
// Erzeugt alle Spiel-Texturen rein deterministisch in src/assets/textures/:
//   moon.png        – Mond-Sprite mit Kratern + Maria + weichem Halo
//   star.png        – 4-strahliger Star mit weichem Kern (für die Sterne-Felder)
//   cloud_puff.png  – weiche Wolken-Quelle (flacher Boden, flaumiger Kopf)
//   candy_noise.png | kachelbares Gra-Rauschen als Roughness-Map ("Zuckerlabs")
// Aufruf: node tools/gen_textures.mjs [--out <ordner>]
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argOut = process.argv.indexOf('--out');
const OUT = argOut >= 0 ? resolve(process.argv[argOut + 1]) : join(ROOT, 'src', 'assets', 'textures');

// ---------- PNG-Encoder (RGBA8, Filter 0) ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0; // Filter: None
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- PRNG + Value-Noise ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeValueNoise(seed, period) {
  const rnd = mulberry32(seed);
  const lat = new Float32Array(period * period);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const wrap = (v) => ((v % period) + period) % period;
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const tx = smooth(x - xi), ty = smooth(y - yi);
    const v00 = lat[wrap(yi) * period + wrap(xi)];
    const v10 = lat[wrap(yi) * period + wrap(xi + 1)];
    const v01 = lat[wrap(yi + 1) * period + wrap(xi)];
    const v11 = lat[wrap(yi + 1) * period + wrap(xi + 1)];
    return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
  };
}
function fbm(noiseFns, x, y) {
  let v = 0, amp = 0.5, f = 1;
  for (const n of noiseFns) { v += amp * n(x * f, y * f); amp *= 0.5; f *= 2; }
  return v;
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function newCanvas(w, h) { return { w, h, data: Buffer.alloc(w * h * 4) }; }
function put(px, x, y, r, g, b, a) {
  const i = (y * px.w + x) * 4;
  // r/g/b: 0–255 direkt, a: 0–1
  px.data[i] = Math.max(0, Math.min(255, Math.round(r)));
  px.data[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
  px.data[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
  px.data[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
}

// ---------- Mond ----------
function genMoon(S = 256) {
  const px = newCanvas(S, S);
  const C = S / 2, R = S * 0.40;             // Scheibe
  const nMaria = makeValueNoise(1337, 8);
  const nDetail = makeValueNoise(4242, 32);
  const rnd = mulberry32(99);
  // Krater: [x, y (in R-Einheiten), radius, tiefe]
  const craters = [];
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 0.88;
    craters.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: 0.03 + rnd() * 0.11, d: 0.25 + rnd() * 0.5 });
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - C + 0.5) / R, dy = (y - C + 0.5) / R;
    const rr = Math.hypot(dx, dy);
    if (rr <= 1) {
      // Kugel-Shading: Helligkeit fällt zum Rand hin ab (Limb Darkening)
      const z = Math.sqrt(Math.max(0, 1 - rr * rr));
      let shade = 0.55 + 0.45 * Math.pow(z, 0.6);
      // Maria: grobe, dunkle Meere
      const m = nMaria(dx * 2.2 + 4, dy * 2.2 + 4);
      shade *= 1 - 0.28 * sstep(0.55, 0.8, m);
      // Krater: dunkle Mulde + heller Rand
      for (const c of craters) {
        const d = Math.hypot(dx - c.x, dy - c.y) / c.r;
        if (d < 1.25) {
          const bowl = 1 - sstep(0, 1, d);
          const rim = sstep(0.75, 1.0, d) * (1 - sstep(1.0, 1.25, d));
          shade *= 1 - c.d * 0.5 * bowl;
          shade += c.d * 0.35 * rim;
        }
      }
      // Feinkorn
      shade *= 0.92 + 0.16 * nDetail(dx * 9 + 2, dy * 9 + 2);
      shade = clamp01(shade);
      // Kaltweiß, leicht bläulich
      put(px, x, y, shade * 246, shade * 248, shade * 255, 1);
    } else if (rr < 1.9) {
      // Weicher Halo ausserhalb der Scheibe
      const a = Math.pow(1 - sstep(1.0, 1.9, rr), 2.4) * 0.32;
      put(px, x, y, 214, 226, 255, a);
    }
  }
  return px;
}

// ---------- Stern (4-strahlig) ----------
function genStar(S = 64) {
  const px = newCanvas(S, S);
  const C = (S - 1) / 2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - C), dy = (y - C);
    const r = Math.hypot(dx, dy);
    // Kern: gauss'scher Fleck
    const core = Math.exp(-(r * r) / (2 * 2.1 * 2.1));
    // Beugungsstrahlen: gauss entlang der Achsen, mit Dämpfung nach unten
    const ax = Math.exp(-(Math.abs(dy) * Math.abs(dy)) / (2 * 1.15 * 1.15)) * Math.exp(-Math.abs(dx) / 9);
    const ay = Math.exp(-(Math.abs(dx) * Math.abs(dx)) / (2 * 1.15 * 1.15)) * Math.exp(-Math.abs(dy) / 9);
    const halo = Math.exp(-(r * r) / (2 * 7 * 7)) * 0.16;
    const a = clamp01(core * 1.15 + (ax + ay) * 0.5 + halo);
    put(px, x, y, 255, 252, 244, a);
  }
  return px;
}

// ---------- Wolken-Quaste ----------
function genCloud(S = 256) {
  const px = newCanvas(S, S);
  const n1 = makeValueNoise(777, 6), n2 = makeValueNoise(888, 12), n3 = makeValueNoise(999, 24);
  const C = S / 2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x - C) / (S * 0.46), v = (y - C) / (S * 0.34);
    // Form: ellipse, unten abgeflacht (wolkenartiger Boden)
    const rad = Math.hypot(u, v * (v > 0 ? 1.55 : 1.0));
    const mask = 1 - sstep(0.55, 1.0, rad);
    if (mask <= 0.003) { put(px, x, y, 255, 255, 255, 0); continue; }
    // Flaumigkeit: fbm, nach oben hin stärker
    const n = fbm([n1, n2, n3], x / S * 6 + 3, y / S * 6 + 3);
    const puff = clamp01((n - 0.32) * 2.4);
    const a = mask * (0.35 + 0.65 * puff);
    // Licht von oben:oben heller, unten leicht bläulich-schattiert
    const lit = clamp01(0.72 + 0.5 * (0.5 - v) + 0.25 * puff);
    put(px, x, y, 235 + 20 * lit, 240 + 15 * lit, 255, a * 0.95);
  }
  return px;
}

// ---------- Candy-Rauschen (kachelbar, Roughness-Map) ----------
function genNoise(S = 256) {
  const px = newCanvas(S, S);
  const n1 = makeValueNoise(31337, 8), n2 = makeValueNoise(24680, 16), n3 = makeValueNoise(13579, 32);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    // periodische Koordinaten → nahtlos kachelbar
    const n = fbm([n1, n2, n3], (x / S) * 8, (y / S) * 8);
    const v = clamp01(0.5 + (n - 0.5) * 1.5);
    const g = 140 + v * 100; // mittelhellers Grau (roughness ~0.55..0.94)
    put(px, x, y, g, g, g, 1);
  }
  return px;
}

// ---------- Main ----------
mkdirSync(OUT, { recursive: true });
const jobs = [
  ['moon.png', genMoon(256)],
  ['star.png', genStar(64)],
  ['cloud_puff.png', genCloud(256)],
  ['candy_noise.png', genNoise(256)],
];
for (const [name, px] of jobs) {
  const buf = encodePNG(px.w, px.h, px.data);
  writeFileSync(join(OUT, name), buf);
  console.log(`geschrieben: ${join(OUT, name)} (${px.w}×${px.h}, ${buf.length} Bytes)`);
}
console.log('Fertig. Texturen sind deterministisch – gleiche Seeds, gleiches Bild.');
