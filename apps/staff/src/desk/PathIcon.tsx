/** A prototype icon given as one stroke path (24 × 24), as the desk prototype writes them. */
import Svg, { Path } from "react-native-svg";

export function PathIcon({ d, size = 20, color = "#0F172A", width = 2 }: { d: string; size?: number; color?: string; width?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={d} stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
