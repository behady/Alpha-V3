/** The prototype's small line icons, path for path. */
import Svg, { Circle, Path, Rect } from "react-native-svg";

type Name = "calendar" | "search" | "person" | "chevronDown" | "chevronRight" | "noSignal" | "tick";

export function Icon({ name, size = 20, color = "#0F172A", width = 2 }: { name: Name; size?: number; color?: string; width?: number }) {
  const common = { fill: "none", stroke: color, strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === "calendar" ? (
        <>
          <Rect x={3} y={5} width={18} height={16} rx={3} {...common} />
          <Path d="M8 3v4M16 3v4M3 10h18" {...common} />
        </>
      ) : name === "search" ? (
        <>
          <Circle cx={11} cy={11} r={7} {...common} />
          <Path d="M20 20l-4-4" {...common} />
        </>
      ) : name === "person" ? (
        <>
          <Circle cx={12} cy={8} r={4} {...common} />
          <Path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" {...common} />
        </>
      ) : name === "chevronDown" ? (
        <Path d="M6 9l6 6 6-6" {...common} />
      ) : name === "chevronRight" ? (
        <Path d="M9 6l6 6-6 6" {...common} />
      ) : name === "tick" ? (
        <Path d="M5 12l5 5 9-10" {...common} />
      ) : (
        <>
          <Path d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0" {...common} />
          <Circle cx={12} cy={19} r={1} {...common} />
          <Path d="M3 3l18 18" {...common} />
        </>
      )}
    </Svg>
  );
}
