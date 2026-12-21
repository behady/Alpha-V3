/**
 * Makes the dentist app's three paper sounds (the notebook opening, closing, and a note being
 * written) — the prototype's own recipe (design/prototype/Profile.dc.html, `paperSound`): shaped
 * noise through a high-pass and a band-pass filter. The prototype makes them in the browser each
 * time; a phone plays files, so they are made once here and kept in apps/staff/assets/sounds.
 *
 *   node scripts/staff-app-paper-sounds.mjs
 *
 * The noise is seeded, so running it again writes the same files.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 22050;
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "staff", "assets", "sounds");

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One second-order filter (the Web Audio "biquad"), run over the samples. */
function biquad(samples, kind, freq, q) {
  const w = (2 * Math.PI * freq) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const [b0, b1, b2] = kind === "highpass" ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [alpha, 0, -alpha];
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const out = new Float64Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

function paper(kind, seed) {
  const rand = seeded(seed);
  const seconds = kind === "open" ? 0.5 : kind === "close" ? 0.28 : 0.75;
  const n = Math.floor(RATE * seconds);
  let d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const env =
      kind === "save"
        ? Math.pow(Math.max(0, Math.sin(Math.PI * t * 4)), 3) * (t < 0.75 ? 0.55 : 1.0) + (t > 0.78 ? Math.sin((Math.PI * (t - 0.78)) / 0.22) : 0)
        : Math.sin(Math.PI * t) * (1 - 0.5 * t);
    const crackle = rand() < (kind === "save" && t < 0.75 ? 0.5 : 0.18) ? 1 : 0.3;
    d[i] = (rand() * 2 - 1) * env * crackle;
  }
  d = biquad(d, "highpass", kind === "save" ? 1400 : 700, Math.SQRT1_2);
  d = biquad(d, "bandpass", kind === "save" ? 4200 : 2600, 0.6);
  const gain = kind === "close" ? 0.35 : 0.6;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, d[i] * gain)) * 32767), 44 + i * 2);
  return wav;
}

mkdirSync(OUT, { recursive: true });
for (const [kind, seed] of [["open", 11], ["close", 22], ["save", 33]]) {
  const wav = paper(kind, seed);
  writeFileSync(join(OUT, `paper-${kind}.wav`), wav);
  console.log(`paper-${kind}.wav ${wav.length} bytes`);
}
