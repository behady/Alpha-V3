/** One tooth, drawn from its layers — the prototype's own artwork (src/logic/toothArt.ts). */
import Svg, { G, Path } from "react-native-svg";

import type { Layer } from "~/logic/toothArt";

export function Tooth({ layers, flip, width, height }: { layers: Layer[]; flip: string; width: number | `${number}%`; height: number | `${number}%` }) {
  return (
    <Svg viewBox="0 -14 80 124" width={width} height={height} fill="none">
      <G transform={flip}>
        {layers.map((l, i) => (
          <Path key={i} d={l.d} fill={l.f} stroke={l.s} strokeWidth={l.w} strokeOpacity={l.o} strokeLinecap="round" strokeLinejoin="round" {...(l.da === "none" ? null : { strokeDasharray: l.da })} />
        ))}
      </G>
    </Svg>
  );
}
