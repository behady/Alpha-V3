/** The prototype's spinner: three quarters of a circle, one turn every 0.9 s. */
import { useEffect, useRef } from "react";
import { Animated, Easing, Platform } from "react-native";
import Svg, { Path } from "react-native-svg";

import { colors } from "~/theme";

export function Spinner({ size = 40, color = colors.slab }: { size?: number; color?: string }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: Platform.OS !== "web" }));
    loop.start();
    return () => loop.stop();
  }, [turn]);
  return (
    <Animated.View style={{ width: size, height: size, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] }}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path d="M12 3a9 9 0 1 1-9 9" stroke={color} strokeWidth={2.4} strokeLinecap="round" opacity={0.9} />
      </Svg>
    </Animated.View>
  );
}
