/**
 * One tooth, drawn from its layers — the prototype's own artwork (src/logic/toothArt.ts). Work that
 * is under way moves (the file going down the canal, the filling being cured) while its "Moving
 * drawings" switch is on; switched off, it stands still with the prototype's small yellow dot.
 */
import { Animated, Easing } from "react-native";
import Svg, { Circle, G, Path, type PathProps } from "react-native-svg";

import { layerMove, type LayerMove } from "~/logic/motion";
import type { Layer } from "~/logic/toothArt";

import { useMoves, useRun } from "./Motion";

// `collapsable` is a phone-only hint the animation wrapper adds; a browser's <path> must not get it.
const BarePath = ({ collapsable: _phoneOnly, ...rest }: PathProps & { collapsable?: boolean }) => <Path {...rest} />;
const MovingPath = Animated.createAnimatedComponent(BarePath);
const look = (l: Layer) => ({ d: l.d, fill: l.f, stroke: l.s, strokeWidth: l.w, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, ...(l.da === "none" ? null : { strokeDasharray: l.da }) });

/** One moving layer: the property the drawing names, through the values it names, one round in its time. */
function Moving({ layer, move }: { layer: Layer; move: LayerMove }) {
  // Driven in JS: a dash offset is not a property the phone's own animation driver can move.
  const v = useRun(move.ms, true, { js: true });
  const n = move.values.length - 1;
  const value = v.interpolate({ inputRange: move.values.map((_, i) => i / n), outputRange: move.values, easing: n > 1 ? Easing.inOut(Easing.ease) : Easing.linear });
  return move.prop === "dash" ? <MovingPath {...look(layer)} strokeOpacity={layer.o} strokeDashoffset={value} /> : <MovingPath {...look(layer)} strokeOpacity={layer.o} opacity={value} />;
}

export function Tooth({ layers, flip, width, height }: { layers: Layer[]; flip: string; width: number | `${number}%`; height: number | `${number}%` }) {
  const id = layers.find((l) => l.m)?.m ?? "";
  const on = useMoves(id);
  return (
    <Svg viewBox="0 -14 80 124" width={width} height={height} fill="none">
      <G transform={flip}>
        {layers.map((l, i) => {
          const move = on && l.m ? layerMove(l) : null;
          return move ? <Moving key={i} layer={l} move={move} /> : <Path key={i} {...look(l)} strokeOpacity={l.o} />;
        })}
      </G>
      {id && !on ? <Circle cx={64} cy={0} r={9} fill="#FACC15" stroke="#FFFFFF" strokeWidth={3} /> : null}
    </Svg>
  );
}
