/** The prototype's small line icons, path for path. */
import Svg, { Circle, Path, Rect } from "react-native-svg";

type Name = "chat" | "download" | "mic" | "flask" | "info" | "calendar" | "search" | "person" | "chevronDown" | "chevronRight" | "chevronLeft" | "noSignal" | "tick" | "pencil" | "bell" | "phone" | "pin" | "mapPin" | "clock" | "x" | "alert" | "plus" | "camera" | "xray";

/** Icons that are nothing but strokes: the prototype's own paths. */
const STROKES: Partial<Record<Name, string[]>> = {
  chevronLeft: ["M15 6l-6 6 6 6"],
  flask: ["M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"],
  info: ["M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z", "M12 8h.01M11 12h1v5h1"],
  pencil: ["M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"],
  bell: ["M6 16V11a6 6 0 0 1 12 0v5l2 2H4z", "M10 21h4"],
  phone: ["M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"],
  pin: ["M9 4h6l-1 5 3 3H7l3-3z", "M12 12v8"],
  x: ["M6 6l12 12M18 6L6 18"],
  alert: ["M12 3l9.5 17h-19z", "M12 10v4"],
  plus: ["M12 5v14M5 12h14"],
  chat: ["M4 5h16v11H9l-5 4z"],
  download: ["M12 4v11M7 11l5 5 5-5", "M5 20h14"],
};

export function Icon({ name, size = 20, color = "#0F172A", width = 2 }: { name: Name; size?: number; color?: string; width?: number }) {
  const common = { fill: "none", stroke: color, strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {STROKES[name] ? (
        STROKES[name]!.map((d) => <Path key={d} d={d} {...common} />)
      ) : name === "clock" ? (
        <>
          <Circle cx={12} cy={12} r={9} {...common} />
          <Path d="M12 7v5l3 2" {...common} />
        </>
      ) : name === "mapPin" ? (
        <>
          <Path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" {...common} />
          <Circle cx={12} cy={10} r={2.5} {...common} />
        </>
      ) : name === "mic" ? (
        <>
          <Rect x={9} y={3} width={6} height={12} rx={3} {...common} />
          <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" {...common} />
        </>
      ) : name === "camera" ? (
        <>
          <Path d="M4 8h3l2-3h6l2 3h3v11H4z" {...common} />
          <Circle cx={12} cy={13} r={3.5} {...common} />
        </>
      ) : name === "xray" ? (
        <>
          <Rect x={4} y={4} width={16} height={16} rx={3} {...common} />
          <Path d="M9 8c0 4 1 8 3 8s3-4 3-8" {...common} />
        </>
      ) : name === "calendar" ? (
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
