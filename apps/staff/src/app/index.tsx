import { Text, View } from "react-native";

import { colors, fonts } from "~/theme";

export default function Hello() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.page }}>
      <Text style={{ fontFamily: fonts.heading, fontSize: 20, color: colors.ink }}>Alpha Dental Dentist</Text>
    </View>
  );
}
