/**
 * The tooth drawings — design/prototype/Profile.dc.html, path for path. One tooth is a stack of
 * layers (outline, then what was done to it); `toothLayers` builds the stack from what is known
 * about the tooth. Lower teeth are drawn as they are; upper teeth are the same drawing turned over
 * (`flipOf`).
 *
 * `a` names the prototype's movement for a layer (the file going down a canal, a filling being
 * cured). The movements themselves arrive with the motion part; the drawing is complete without them.
 */

/** `m`: the Moving-drawings switch a moving layer answers to ("tooth:rct"); absent on a layer that stands still. */
export type Layer = { d: string; f: string; s: string; w: number; da: string; o: number; a: string; an: string; av: string; dur: string; m?: string };

/** What a tooth shows: `t` the kind of work or finding, `k` how far it has got. */
export type ToothKind = "gone" | "decay" | "implant" | "pontic" | "crown" | "abut" | "rct" | "fill" | "veneer" | "temp" | "post" | "ext";
export type ToothRec = { t: ToothKind; k?: "planned" | "ongoing" | "done"; side?: "l" | "r" };

export type Shape = {
  M: string; ROOTS: string; STUMP: string; PC: string; OCC: string; CAP: string; RL: string; RL1: string;
  FILE: string; HANDLE: string; POST: string; CORE: string;
  SHINE?: string; VEN?: string; LIGHT?: string; DOTS?: string;
};
const P: Record<string, string> = {
  M: 'M14 40 C10 22 18 10 28 12 C34 13 36 18 40 18 C44 18 46 13 52 12 C62 10 70 22 66 40 C64 50 60 54 58 58 C58 76 56 92 52 102 C49 105 46 100 46 92 C45 80 44 68 40 64 C36 68 35 80 34 92 C34 100 31 105 28 102 C24 92 22 76 22 58 C20 54 16 50 14 40 Z',
  ROOTS: 'M22 58 C22 76 24 92 28 102 C31 105 34 100 34 92 C35 80 36 68 40 64 C44 68 45 80 46 92 C46 100 49 105 52 102 C56 92 58 76 58 58 Z',
  PC: 'M28 40 C32 35 48 35 52 40 L50 54 L30 54 Z',
  OCC: 'M27 22 C34 27 46 27 53 22 L51 34 C45 37 35 37 29 34 Z',
  CAP: 'M12 40 C8 20 17 6 28 8 C34 9 36 14 40 14 C44 14 46 9 52 8 C63 6 72 20 68 40 C66 52 61 57 58 60 L22 60 C19 57 14 52 12 40 Z',
  STUMP: 'M21 44 C20 32 25 24 32 24 L48 24 C55 24 60 32 59 44 C58 51 58 55 58 58 L22 58 C22 55 22 51 21 44 Z',
  GUM: 'M6 62 C16 56 24 66 40 60 C56 66 64 56 74 62',
  RL: 'M30 52 C29 70 29 86 30 98 M50 52 C51 70 51 86 50 98',
  RL1: 'M30 98 C29 86 29 70 30 52',
  FILE: 'M50 -6 L50 70', HANDLE: 'M44 -14 h12 v12 h-12 Z',
  LIGHT: 'M34 -2 L46 -2 L54 28 L26 28 Z', HEAD: 'M30 -14 h20 v12 h-20 Z',
  IMPL: 'M37 64 H43 Q48 64 48 69 V99 Q48 104 43 104 H37 Q32 104 32 99 V69 Q32 64 37 64 Z',
  IMPLT: 'M32 72 L48 76 M32 80 L48 84 M32 88 L48 92 M32 96 L48 100',
  VEN: 'M18 16 C26 9 54 9 62 16 L63 38 C55 46 25 46 17 38 Z',
  XX: 'M14 8 L66 100 M66 8 L14 100',
  POST: 'M50 40 L50 86', CORE: 'M34 28 h22 v16 h-22 Z',
  DOTS: 'M33 27 h0.1 M40 30 h0.1 M47 27 h0.1 M36 32 h0.1 M44 32 h0.1',
  SPOT: 'M41 26 a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0',
  SEL: 'M2 -12 H78 V108 H2 Z',
  SHINE: 'M26 20 L23 32 M32 18 L30 25',
  CONNL: 'M-6 34 L10 34', CONNR: 'M70 34 L86 34'
};
const INK = '#0F172A';
const SM: Record<string, [string, string]> = { chFile: ['stroke-dashoffset', '0;-18;0'], chSettle: ['opacity', '0.45;1;0.45'], chCure: ['opacity', '0.15;0.85;0.15'], chPulse: ['opacity', '0.35;1;0.35'], chFill: ['stroke-dashoffset', '46;18;18'], chFlow: ['stroke-dashoffset', '0;-24'] };
const L = (d: string, o?: Partial<Layer>): Layer => {
  const x: Layer = { d, f: 'none', s: 'none', w: 0, da: 'none', o: 1, a: 'none', an: 'opacity', av: '1;1', dur: '1s', ...(o || {}) };
  const parts = x.a.split(' '), k = SM[parts[0]];
  x.an = k ? k[0] : 'opacity'; x.av = k ? k[1] : '1;1'; x.dur = k ? parts[1] : '1s';
  return x;
};
const BASE = (S: Shape) => L(S.M, { f: '#FFFFFF', s: INK, w: 3 });
const MOVES: Partial<Record<ToothKind, string>> = { rct: 'tooth:rct', fill: 'tooth:fill', temp: 'tooth:temp', crown: 'tooth:crown', veneer: 'tooth:veneer', implant: 'tooth:implant' };
export function toothLayers(rec: ToothRec | null, picked: boolean, S: Shape): Layer[] {
  const out = stack(rec, picked, S);
  const m = rec ? MOVES[rec.t] : undefined;
  if (m) for (const l of out) if (l.a !== 'none') l.m = m;
  return out;
}
function stack(rec: ToothRec | null, picked: boolean, S: Shape): Layer[] {
  const out: Layer[] = [];
  if (picked) out.push(L(P.SEL, { f: '#FEF3C7', s: '#FACC15', w: 5 }));
  const t = rec ? rec.t : null, k = rec ? rec.k : null;
  const dash = '4 4';
  if (t === 'gone') { out.push(L(S.M, { s: '#CBD5E1', w: 2.5, da: '3 7' }), L(P.GUM, { s: '#94A3B8', w: 3 })); return out; }
  if (t === 'decay') { out.push(L(S.M, { f: '#FEF3C7', s: '#F59E0B', w: 12, o: 0.35 }), BASE(S), L(P.SPOT, { f: '#B45309' })); return out; }
  if (t === 'implant') {
    if (k === 'planned') out.push(L(S.CAP, { s: '#475569', w: 2.5, da: dash }), L(P.IMPL, { s: '#0F766E', w: 2.5, da: dash }));
    else if (k === 'ongoing') out.push(L(P.IMPL, { f: '#CCFBF1', s: '#0F766E', w: 2.5 }), L(P.IMPLT, { s: '#0F766E', w: 2, da: '8 4', a: 'chFlow 1.2s linear infinite' }));
    else out.push(L(S.CAP, { f: '#EDE7DC', s: '#475569', w: 3 }), L(P.IMPL, { f: '#CCFBF1', s: '#0F766E', w: 2.5 }), L(P.IMPLT, { s: '#0F766E', w: 2 }));
    out.push(L(P.GUM, { s: '#94A3B8', w: 3 })); return out;
  }
  if (t === 'pontic') { out.push(L(P.CONNL, { s: '#475569', w: 7 }), L(P.CONNR, { s: '#475569', w: 7 }), L(S.CAP, { f: '#EDE7DC', s: '#475569', w: 3 }), L(P.GUM, { s: '#94A3B8', w: 3 })); return out; }
  if (t === 'crown' && k === 'ongoing') { out.push(L(S.ROOTS, { f: '#FFFFFF', s: INK, w: 3 }), L(S.STUMP, { f: '#FFFFFF', s: INK, w: 3 }), L(S.CAP, { f: '#EDE7DC', s: '#475569', w: 3, a: 'chSettle 2.8s ease-in-out infinite' })); return out; }
  out.push(BASE(S));
  if (t === 'rct') {
    if (k === 'done') out.push(L(S.PC, { f: '#EF7F95' }), L(S.RL, { s: '#EF7F95', w: 6 }));
    else if (k === 'ongoing') out.push(L(S.RL, { s: '#FBD5DC', w: 6 }), L(S.RL1, { s: '#EF7F95', w: 6, da: '46 60', a: 'chFill 3s ease-in-out infinite' }), L(S.FILE, { s: '#64748B', w: 3, da: '64 200', a: 'chFile 1s' }), L(S.HANDLE, { f: '#FACC15', s: INK, w: 1.5 }));
    else out.push(L(S.RL, { s: '#EF7F95', w: 3.5, da: '4 5' }));
  } else if (t === 'fill') {
    if (k === 'done') out.push(L(S.OCC, { f: '#93C5FD', s: '#1D4ED8', w: 2.5 }));
    else if (k === 'ongoing') out.push(L(S.OCC, { f: '#93C5FD', s: '#1D4ED8', w: 2.5, a: 'chPulse 1.4s ease-in-out infinite' }), L(S.LIGHT || P.LIGHT, { f: '#3B82F6', a: 'chCure 1.4s ease-in-out infinite' }), L(P.HEAD, { f: INK }));
    else out.push(L(S.OCC, { s: '#1D4ED8', w: 2.5, da: dash }));
  } else if (t === 'crown' || t === 'abut') {
    if (k === 'planned') out.push(L(S.CAP, { s: '#475569', w: 2.5, da: dash }));
    else out.push(L(S.CAP, { f: '#EDE7DC', s: '#475569', w: 3 }));
    if (t === 'abut') out.push(L(rec && rec.side === 'l' ? P.CONNL : P.CONNR, { s: '#475569', w: 7 }));
  } else if (t === 'veneer') {
    if (k === 'planned') out.push(L(S.VEN || P.VEN, { s: '#7C3AED', w: 2.5, da: dash }));
    else out.push(L(S.VEN || P.VEN, { f: '#DDD6FE', s: '#7C3AED', w: 2.5, a: k === 'ongoing' ? 'chPulse 1.8s ease-in-out infinite' : 'none' }), L(S.SHINE || P.SHINE, { s: '#FFFFFF', w: 3, a: k === 'ongoing' ? 'chPulse 1.8s ease-in-out infinite' : 'none' }));
  } else if (t === 'temp') {
    const a = k === 'ongoing' ? 'chPulse 1.6s ease-in-out infinite' : 'none';
    out.push(L(S.OCC, { f: '#D6D3D1', s: '#78716C', w: 2.5, a: a }), L(S.DOTS || P.DOTS, { s: '#78716C', w: 2.6, a: a }));
  } else if (t === 'post') {
    out.push(L(S.RL1, { s: '#EF7F95', w: 6 }), L(S.POST, { s: '#64748B', w: k === 'planned' ? 3 : 6, da: k === 'planned' ? dash : 'none' }));
    if (k !== 'planned') out.push(L(S.CORE, { f: '#94A3B8' }));
  } else if (t === 'ext') {
    out.push(L(P.XX, { s: '#334155', w: 3, da: '6 6' }));
  }
  return out;
}
export const MOLAR: Shape = { M: P.M, ROOTS: P.ROOTS, STUMP: P.STUMP, PC: P.PC, OCC: P.OCC, CAP: P.CAP, RL: P.RL, RL1: P.RL1, FILE: P.FILE, HANDLE: P.HANDLE, POST: P.POST, CORE: P.CORE };
const ONE: Partial<Shape> = { FILE: 'M40 -6 L40 80', HANDLE: 'M34 -14 h12 v12 h-12 Z', POST: 'M40 40 L40 86', CORE: 'M33 26 h14 v16 h-14 Z' };
const mk = (o: Omit<Shape, 'RL1' | 'FILE' | 'HANDLE' | 'POST' | 'CORE'>): Shape => Object.assign({}, ONE as Pick<Shape, 'FILE' | 'HANDLE' | 'POST' | 'CORE'>, o, { RL1: o.RL.replace(/^M(\S+) (\S+) L(\S+) (\S+)$/, 'M$3 $4 L$1 $2') });
const CENTRAL = mk({
  SHINE: 'M30 13 L27 28 M36 11 L34 19',
  M: 'M19 10 Q19 5 25 5 L55 5 Q61 5 61 10 C61 22 58 34 52 50 C51 70 47 92 42 103 Q40 106 38 103 C33 92 29 70 28 50 C22 34 19 22 19 10 Z',
  CAP: 'M16 10 Q16 2 25 2 L55 2 Q64 2 64 10 C64 23 61 36 55 54 L25 54 C19 36 16 23 16 10 Z',
  STUMP: 'M27 16 Q27 12 32 12 L48 12 Q53 12 53 16 L51 50 L29 50 Z',
  ROOTS: 'M28 50 C29 70 33 92 38 103 Q40 106 42 103 C47 92 51 70 52 50 Z',
  PC: 'M36 26 Q40 18 44 26 L43 50 L37 50 Z', RL: 'M40 50 L40 100',
  OCC: 'M23 10 Q23 8 26 8 L54 8 Q57 8 57 10 L56 22 C48 26 32 26 24 22 Z',
  VEN: 'M21 10 Q21 7 26 7 L54 7 Q59 7 59 10 C59 22 56 33 51 47 C46 50 34 50 29 47 C24 33 21 22 21 10 Z',
  LIGHT: 'M35 -2 L45 -2 L54 14 L26 14 Z', DOTS: 'M32 14 h0.1 M40 17 h0.1 M48 14 h0.1'
});
const LATERAL = mk({
  SHINE: 'M32 15 L30 29 M37 13 L35 20',
  M: 'M23 14 Q23 6 31 6 L49 6 Q57 6 57 14 C57 25 54 36 50 50 C49 68 46 87 42 97 Q40 100 38 97 C34 87 31 68 30 50 C26 36 23 25 23 14 Z',
  CAP: 'M20 14 Q20 3 31 3 L49 3 Q60 3 60 14 C60 26 57 38 53 54 L27 54 C23 38 20 26 20 14 Z',
  STUMP: 'M30 18 Q30 14 35 14 L45 14 Q50 14 50 18 L49 50 L31 50 Z',
  ROOTS: 'M30 50 C31 68 34 87 38 97 Q40 100 42 97 C46 87 49 68 50 50 Z',
  PC: 'M37 28 Q40 21 43 28 L42 50 L38 50 Z', RL: 'M40 50 L40 95',
  OCC: 'M26 14 Q26 9 32 9 L48 9 Q54 9 54 14 L53 23 C46 27 34 27 27 23 Z',
  VEN: 'M25 14 Q25 8 31 8 L49 8 Q55 8 55 14 C55 25 52 35 49 47 C45 50 35 50 31 47 C28 35 25 25 25 14 Z',
  LIGHT: 'M35 -2 L45 -2 L52 16 L28 16 Z', DOTS: 'M33 15 h0.1 M40 19 h0.1 M47 15 h0.1'
});
const CANINE = mk({
  SHINE: 'M34 21 L31 34 M39 14 L37 21',
  M: 'M38 4 Q40 1 42 4 L57 19 C60 23 59 30 56 38 C54 44 53 49 52 54 C51 76 46 98 42 107 Q40 110 38 107 C34 98 29 76 28 54 C27 49 25 43 23 37 C20 29 20 22 23 18 Z',
  CAP: 'M38 1 Q40 -2 42 1 L60 17 C63 22 62 30 59 39 C57 46 56 51 55 58 L25 58 C24 51 23 45 20 38 C17 29 17 21 20 16 Z',
  STUMP: 'M38 12 Q40 10 42 12 L51 22 C53 26 53 30 52 35 L51 54 L29 54 L28 35 C27 30 27 26 29 22 Z',
  ROOTS: 'M28 54 C29 76 34 98 38 107 Q40 110 42 107 C46 98 51 76 52 54 Z',
  PC: 'M38 26 Q40 16 42 26 L43 54 L37 54 Z', RL: 'M40 54 L40 104',
  OCC: 'M39 8 Q40 7 41 8 L54 20 C56 22 56 25 55 28 C49 32 31 32 25 28 C24 25 24 22 26 20 Z',
  VEN: 'M39 6 Q40 5 41 6 L55 19 C57 22 57 28 55 35 C53 42 52 47 51 51 C45 54 35 54 29 51 C28 47 27 42 25 35 C23 28 23 22 25 19 Z',
  LIGHT: 'M36 -2 L44 -2 L50 12 L30 12 Z', DOTS: 'M33 23 h0.1 M40 18 h0.1 M47 23 h0.1'
});
const PREMOLAR = mk({
  SHINE: 'M30 21 L27 34 M36 16 L34 23',
  M: 'M34 9 Q40 5 46 9 L58 16 C64 20 65 28 62 36 C60 43 57 49 55 54 C55 72 50 90 44 99 Q40 103 36 99 C30 90 25 72 25 54 C23 49 20 43 18 36 C15 28 16 20 22 16 Z',
  CAP: 'M33 6 Q40 1 47 6 L60 14 C67 18 68 28 65 37 C63 45 60 51 58 58 L22 58 C20 51 17 45 15 37 C12 28 13 18 20 14 Z',
  STUMP: 'M36 15 Q40 13 44 15 L52 20 C56 23 56 28 55 33 L54 54 L26 54 L25 33 C24 28 24 23 28 20 Z',
  ROOTS: 'M25 54 C25 72 30 90 36 99 Q40 103 44 99 C50 90 55 72 55 54 Z',
  PC: 'M35 30 Q40 22 45 30 L45 54 L35 54 Z', RL: 'M40 54 L40 97',
  OCC: 'M35 13 Q40 10 45 13 L56 19 C60 22 61 27 59 31 C52 35 28 35 21 31 C19 27 20 22 24 19 Z',
  VEN: 'M35 11 Q40 8 45 11 L57 18 C61 21 62 27 60 34 C58 41 56 46 54 51 C47 54 33 54 26 51 C24 46 22 41 20 34 C18 27 19 21 23 18 Z',
  LIGHT: 'M35 -2 L45 -2 L54 16 L26 16 Z', DOTS: 'M31 24 h0.1 M40 20 h0.1 M49 24 h0.1'
});
export const SHAPE_OF: Record<string, Shape> = { 1: CENTRAL, 2: LATERAL, 3: CANINE, 4: PREMOLAR, 5: PREMOLAR, 6: MOLAR, 7: MOLAR, 8: MOLAR, A: CENTRAL, B: LATERAL, C: CANINE, D: MOLAR, E: MOLAR };

/** Upper teeth: the drawing turned over, crown down. `code` is quadrant + position ("UR6"). */
export function flipOf(code: string): string {
  return code[0] === "U" ? "translate(0 96) scale(1 -1)" : "translate(0 0)";
}

export function shapeOf(code: string): Shape {
  return SHAPE_OF[code.slice(2)] || MOLAR;
}

/**
 * Which drawing a treatment's name asks for. The prototype's English words, plus the words Egyptian
 * clinics type. Order matters: "root canal filling" / «حشو عصب» is a root canal, not a filling.
 */
export function kindOf(name: string): ToothKind | null {
  const n = String(name || "").toLowerCase();
  if (/root canal|endo|rct|عصب|جذور/.test(n)) return "rct";
  if (/temporary|مؤقت/.test(n)) return "temp";
  if (/filling|restoration|composite|amalgam|حشو|حشوة/.test(n)) return "fill";
  if (/implant|زراع|زرع/.test(n)) return "implant";
  if (/veneer|فينير|عدس/.test(n)) return "veneer";
  if (/post|دعام/.test(n)) return "post";
  if (/crown|bridge|تاج|طربوش|كراون|جسر|كوبري/.test(n)) return "crown";
  if (/extraction|خلع/.test(n)) return "ext";
  return null;
}
