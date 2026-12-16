/** Anything tappable. The prototype's buttons shrink to 97% while pressed; so do these. */
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

export function Press({ style, disabled, children, ...rest }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      {...rest}
      disabled={disabled}
      accessibilityRole={rest.accessibilityRole ?? "button"}
      style={({ pressed }) => [style, pressed && !disabled ? { transform: [{ scale: 0.97 }] } : null]}>
      {children}
    </Pressable>
  );
}
