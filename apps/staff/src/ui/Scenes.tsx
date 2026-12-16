/**
 * The drawings on the big patient card, copied point for point from design/prototype/Main.dc.html
 * (the 358 × 172 scenes). They stand still here; their small movements arrive with the motion part.
 */
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Rect } from "react-native-svg";

import type { Stage } from "~/logic/today";

const INK = "#111318";
const PAPER = "#F5F6F8";
const YELLOW = "#FACC15";

const Floor = () => <Line x1={16} y1={156} x2={342} y2={156} opacity={0.2} />;
const Clock = () => (
  <>
    <Circle cx={64} cy={70} r={20} />
    <Line x1={64} y1={70} x2={64} y2={59} />
    <Line x1={64} y1={70} x2={77} y2={70} />
  </>
);
const Seat = () => <Path d="M146 76 L150 122 L214 122 M156 122 L156 156 M208 122 L208 156" />;

function Booked() {
  return (
    <>
      <Floor />
      <Clock />
      <Seat />
      <Rect x={270} y={52} width={50} height={104} rx={3} />
      <Path d="M270 52 L292 62 L292 150 L270 156" fill={YELLOW} />
      <Circle cx={286} cy={106} r={2} />
      <Path d="M262 152 L226 152" strokeDasharray="3 9" opacity={0.5} />
    </>
  );
}

function Waiting() {
  return (
    <>
      <Floor />
      <Clock />
      <Path d="M290 156 L294 128 L318 128 L322 156 M306 128 C300 108 290 102 282 100 M306 128 C310 106 322 98 330 96 M306 128 L306 94" />
      <Seat />
      <Path d="M172 71 L170 118 L206 120 L208 152 L222 152" />
      <Path d="M171 84 L160 104 L178 112" />
      <Circle cx={172} cy={58} r={12} fill="#FEF9E6" />
      <Path d="M176 60 q3 2 6 0" />
      <Path d="M172 84 L190 102 L198 90" />
      <Rect x={193} y={76} width={12} height={13} rx={2} fill={YELLOW} />
      <Path d="M205 80 q5 1 0 6" />
      <G strokeWidth={2} opacity={0.5}>
        <Path d="M196 70 q-4 -5 0 -10 q4 -5 0 -10" />
        <Path d="M203 70 q-4 -5 0 -10 q4 -5 0 -10" />
      </G>
    </>
  );
}

function Restless() {
  return (
    <>
      <Floor />
      <Clock />
      <Seat />
      <Path d="M174 71 L170 118 L206 120 L208 152" />
      <Path d="M208 152 L222 152" />
      <Path d="M171 86 L160 106 L176 114" />
      <Path d="M173 84 L188 100 L182 80" />
      <Rect x={177} y={73} width={10} height={8} rx={2} fill={YELLOW} />
      <Circle cx={174} cy={58} r={12} fill="#FCEFD6" />
      <Path d="M168 54 l5 2 M177 56 l5 -2 M171 63 q3 -2 6 0" />
      <Path d="M152 42 l-9 -6 M148 54 l-11 0 M156 31 l-4 -9" />
      <Path d="M232 126 L268 126 M250 126 L250 156" />
      <Rect x={243} y={112} width={12} height={14} rx={2} />
    </>
  );
}

function InChair() {
  return (
    <>
      <Floor />
      <Polygon points="246,48 270,48 96,110 46,74" fill={YELLOW} stroke="none" opacity={0.22} />
      <Path d="M342 8 L302 8 L266 36" />
      <Ellipse cx={258} cy={44} rx={16} ry={7} fill={YELLOW} stroke="none" />
      <Path d="M150 156 L150 128 M118 156 L182 156 M52 88 L92 128 L196 128 L236 104" />
      <Rect x={38} y={74} width={18} height={12} rx={4} />
      <Circle cx={64} cy={84} r={11} fill={INK} />
      <Path d="M74 92 L110 118 L188 118 L226 98 M110 112 L140 102" />
      <Path d="M272 120 L320 120 M296 120 L296 156 M280 114 L288 114 M298 114 L310 114" opacity={0.7} />
    </>
  );
}

/** Done was pressed: a yellow tick, the desk on the right, the patient on the way to it. */
function Leaving() {
  return (
    <>
      <Floor />
      <Circle cx={72} cy={82} r={26} fill={YELLOW} stroke="none" />
      <Path d="M60 82 l8 8 l16 -18" />
      <Path d="M286 110 L342 110 M298 110 L298 156" />
      <G transform="translate(72 0)">
        <Circle cx={170} cy={58} r={12} fill="#EEF2F6" />
        <Path d="M170 71 L170 112 M170 84 L182 104" />
        <Path d="M170 112 L160 152" />
        <Path d="M170 112 L182 150" />
      </G>
    </>
  );
}

export function Scene({ stage }: { stage: Stage }) {
  const dark = stage === "chair";
  return (
    <Svg width="100%" height={172} viewBox="0 0 358 172" preserveAspectRatio="xMidYMid meet">
      <G fill="none" stroke={dark ? PAPER : INK} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
        {stage === "chair" ? <InChair /> : stage === "leaving" ? <Leaving /> : stage === "late" ? <Restless /> : stage === "waiting" ? <Waiting /> : <Booked />}
      </G>
    </Svg>
  );
}

/** The scene's own backdrop (prototype: sceneBg). */
export function sceneBg(stage: Stage): string {
  if (stage === "chair") return "#111318";
  if (stage === "late") return "#FCEFD6";
  if (stage === "waiting") return "#FEF9E6";
  return "#EEF2F6";
}
