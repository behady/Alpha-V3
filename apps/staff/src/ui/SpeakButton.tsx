/**
 * The speak button — the prototype's microphone beside (or inside) a text box. A tap listens, what
 * is said is added after what is typed, a second tap stops. Absent on a phone that cannot listen.
 */
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { canListen, listen } from "~/data/speech";
import { joinSpoken, speakLabel, speakLocale, speakProblem } from "~/logic/speak";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { say } from "./Toast";

type Props = {
  value: string;
  onChange: (next: string) => void;
  /** The box's own limit. */
  max: number;
  /** "round": the yellow circle inside a box · "square": the white button beside Save. */
  shape: "round" | "square";
  /** The square's border, the colour of the box it sits with. */
  border?: string;
  icon?: number;
  disabled?: boolean;
  label?: string;
};

export function SpeakButton({ value, onChange, max, shape, border = "#E2E8F0", icon, disabled, label }: Props) {
  const { lang } = useSession();
  const [able] = useState(canListen);
  const [listening, setListening] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  // What is typed when the phrase arrives, not when the button was tapped.
  const latest = useRef({ value, onChange, max });
  useEffect(() => {
    latest.current = { value, onChange, max };
  });
  useEffect(() => () => stop.current?.(), []);
  if (!able) return null;

  const press = async () => {
    if (listening) {
      stop.current?.();
      return;
    }
    setListening(true);
    stop.current = await listen(speakLocale(lang), {
      said: (text) => latest.current.onChange(joinSpoken(latest.current.value, text, latest.current.max)),
      end: (problem) => {
        stop.current = null;
        setListening(false);
        const line = speakProblem(problem, lang);
        if (line) say(line);
      },
    });
  };

  const round = shape === "round";
  const size = round ? 44 : 56;
  return (
    <Press
      onPress={press}
      disabled={disabled}
      accessibilityLabel={listening ? speakLabel(true, lang) : (label ?? speakLabel(false, lang))}
      accessibilityState={{ busy: listening }}
      style={{
        width: size,
        height: size,
        borderRadius: round ? 22 : 16,
        borderWidth: round || listening ? 0 : 1,
        borderColor: border,
        backgroundColor: listening ? "#111318" : round ? "#FACC15" : "#FFFFFF",
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.45 : 1,
      }}>
      {listening ? <View style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: "#FFFFFF" }} /> : <Icon name="mic" size={icon ?? (round ? 20 : 22)} color={round ? "#1A1206" : "#0F172A"} />}
    </Press>
  );
}
