/**
 * The full mouth as a dentist's chart draws it, seen from the biting side: sixteen teeth on the
 * upper arch, sixteen on the lower. Decoration for the sign-in screen's side panel, so it is
 * hidden from screen readers and carries no patient meaning.
 */

/** Half an arch, from the midline back: width along the arch, depth across it, in millimetres. */
const HALF = [
  { w: 8.6, d: 6.6, kind: "front" },
  { w: 6.8, d: 6.2, kind: "front" },
  { w: 7.6, d: 7.8, kind: "canine" },
  { w: 7.2, d: 9, kind: "premolar" },
  { w: 7, d: 9, kind: "premolar" },
  { w: 10.4, d: 11, kind: "molar" },
  { w: 9.8, d: 10.8, kind: "molar" },
  { w: 8.8, d: 9.8, kind: "molar" },
] as const;

const RX = 28;
const RY = 47;
const GAP = 0.7;

type Tooth = { x: number; y: number; angle: number; w: number; d: number; kind: (typeof HALF)[number]["kind"] };

/** Walk the arch's curve by true distance, so the teeth touch evenly however tightly it bends. */
function halfArch(): Tooth[] {
  const teeth: Tooth[] = [];
  const at = (t: number) => ({ x: RX * Math.sin(t), y: -RY * Math.cos(t) });
  const step = 0.002;
  let t = 0;
  let walked = 0;
  let edge = 0;
  for (const tooth of HALF) {
    const target = edge + (tooth.w + GAP) / 2;
    while (walked < target) {
      const a = at(t);
      const b = at(t + step);
      walked += Math.hypot(b.x - a.x, b.y - a.y);
      t += step;
    }
    const p = at(t);
    const angle = (Math.atan2(RY * Math.sin(t), RX * Math.cos(t)) * 180) / Math.PI;
    teeth.push({ ...tooth, x: p.x, y: p.y, angle });
    edge += tooth.w + GAP;
  }
  return teeth;
}

const TEETH = halfArch();
/** How far each arch moves from the middle so the last molars of the two arches do not touch. */
const LAST = TEETH[TEETH.length - 1];
const SHIFT = LAST.y + LAST.w / 2 + 2.5;
const TOP = RY + SHIFT + 5;
const n = (value: number) => value.toFixed(2);

function Crown({ tooth, marked }: { tooth: Tooth; marked: boolean }) {
  const { w, d, kind } = tooth;
  const radius = kind === "molar" ? 3.2 : kind === "premolar" ? 3.4 : kind === "canine" ? 3.6 : 2.6;
  return (
    <g transform={`translate(${n(tooth.x)} ${n(tooth.y)}) rotate(${n(tooth.angle)})`}>
      <rect
        x={n(-w / 2)}
        y={n(-d / 2)}
        width={n(w)}
        height={n(d)}
        rx={radius}
        className={marked ? "fill-ink-slab" : "fill-surface"}
      />
      {/* The grooves that tell a back tooth from a front one. */}
      {kind === "molar" && <path d={`M${n(-w * 0.27)} 0H${n(w * 0.27)}M0 ${n(-d * 0.27)}V${n(d * 0.27)}`} className={marked ? "stroke-accent" : undefined} />}
      {kind === "premolar" && <path d={`M${n(-w * 0.24)} 0H${n(w * 0.24)}`} />}
      {kind === "front" && <path d={`M${n(-w * 0.26)} ${n(d * 0.16)}H${n(w * 0.26)}`} />}
    </g>
  );
}

export default function DentalArch({ className = "" }: { className?: string }) {
  const arch = (lower: boolean) => (
    <g transform={lower ? `translate(0 ${n(SHIFT)}) scale(1 -1)` : `translate(0 ${n(-SHIFT)})`}>
      {TEETH.map((tooth, i) => <Crown key={`r${i}`} tooth={tooth} marked={false} />)}
      <g transform="scale(-1 1)">
        {TEETH.map((tooth, i) => <Crown key={`l${i}`} tooth={tooth} marked={!lower && i === 5} />)}
      </g>
    </g>
  );
  return (
    <svg viewBox={`-36 ${n(-TOP)} 72 ${n(TOP * 2)}`} aria-hidden="true" className={className}>
      <g fill="none" className="stroke-ink-on-accent" strokeWidth={0.55} strokeLinecap="round">
        {arch(false)}
        {arch(true)}
      </g>
    </svg>
  );
}
