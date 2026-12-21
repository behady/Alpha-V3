/** A labelled text box, as on the prototype's sign-in screen: 56 tall, 16 radius, hairline border. */
import { Platform, TextInput, View, type TextInputProps } from "react-native";

import { colors, fonts, radius } from "~/theme";

import { Txt } from "./Txt";

export function Field({ label, error, style, ...rest }: TextInputProps & { label: string; error?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <Txt size={13} weight="600" color={colors.body}>
        {label}
      </Txt>
      <TextInput
        {...rest}
        accessibilityLabel={label}
        placeholderTextColor={colors.faint}
        style={[
          {
            height: 56,
            paddingHorizontal: 16,
            borderRadius: radius.field,
            borderWidth: 1,
            borderColor: error ? colors.dangerLine : colors.line,
            backgroundColor: colors.card,
            fontFamily: fonts.body,
            fontSize: 16,
            color: colors.ink,
          },
          // The browser's own focus ring is not in the prototype.
          Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
          style,
        ]}
      />
    </View>
  );
}
