// The app's entry. The SMS sender's background work must be defined before anything else runs,
// so it also works when Android starts the app's code with no screen (src/data/smsBackground.native.ts).
import "./src/data/smsBackground";
import "expo-router/entry";
