/** Sign in — design/prototype/SignIn.dc.html, steps "start" and "busy". */
import { useNetInfo } from "@react-native-community/netinfo";
import { sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import { useState } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { toLoginEmail } from "@/lib/loginId";
import { auth } from "~/data/firebase";
import { signInWithGoogle } from "~/data/googleSignIn";
import { useSession } from "~/data/SessionProvider";
import { t, type StringKey } from "~/logic/strings";
import { AuthShell } from "~/ui/AuthShell";
import { Button } from "~/ui/Button";
import { Field } from "~/ui/Field";
import { Enter } from "~/ui/Motion";
import { Spinner } from "~/ui/Spinner";
import { Txt } from "~/ui/Txt";
import { colors } from "~/theme";

function GoogleLogo() {
  return (
    <Svg width={20} height={20} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.5 17.6 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.5z" />
      <Path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6z" />
      <Path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.4 0-11.7-4-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z" />
    </Svg>
  );
}

/** Which sentence a failed sign-in shows. Anything unexpected reads as "wrong", never as a code. */
function errorKey(e: unknown): StringKey {
  return (e as { code?: string })?.code === "auth/network-request-failed" ? "signIn.noNet" : "signIn.wrong";
}

export function SignIn({ checking }: { checking: boolean }) {
  const { lang } = useSession();
  const net = useNetInfo();
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const canSign = !!email.trim() && !!pass;

  const signIn = async () => {
    if (!canSign) return;
    setBusy(true);
    setErr("");
    setInfo("");
    try {
      // An email, or a mobile number for staff who have none (lib/loginId).
      await signInWithEmailAndPassword(auth, toLoginEmail(email), pass);
      // Signed in: the session takes over and this screen goes away.
    } catch (e) {
      setPass("");
      setErr(t(errorKey(e), lang));
      setBusy(false);
    }
  };

  const google = async () => {
    setBusy(true);
    setErr("");
    setInfo("");
    try {
      if (!(await signInWithGoogle())) setBusy(false); // the sheet was closed: say nothing
    } catch (e) {
      setErr(t(errorKey(e) === "signIn.noNet" ? "signIn.noNet" : "signIn.googleFailed", lang));
      setBusy(false);
    }
  };

  const forgot = async () => {
    setErr("");
    const address = email.trim();
    // A mobile-number login has no inbox: only an email can get a reset link.
    if (!address || !address.includes("@")) return setInfo(t("signIn.resetNeedEmail", lang));
    try {
      await sendPasswordResetEmail(auth, address);
    } catch (e) {
      if (errorKey(e) === "signIn.noNet") {
        setInfo("");
        return setErr(t("signIn.noNet", lang));
      }
      // Any other failure shows the same sentence: the screen never says whether an address has an account.
    }
    setInfo(t("signIn.resetSent", lang, { email: address }));
  };

  if (busy || checking) {
    return (
      <AuthShell>
        <Enter dy={10} style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16, paddingBottom: 80 }}>
          <Spinner />
          <Txt color={colors.body} center>
            {t("signIn.busy", lang)}
          </Txt>
          {checking && net.isConnected === false ? (
            <Txt size={14} weight="600" color={colors.dangerText} center>
              {t("signIn.noNet", lang)}
            </Txt>
          ) : null}
        </Enter>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <Enter dy={10} style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <Txt m size={26} weight="700" lh={1.25}>
            {t("signIn.title", lang)}
          </Txt>
          <Txt color={colors.body} lh={1.5}>
            {t("signIn.sub", lang)}
          </Txt>
        </View>
        <Button label={t("signIn.google", lang)} onPress={google} left={<GoogleLogo />} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
          <Txt size={13} color={colors.faint}>
            {t("signIn.or", lang)}
          </Txt>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
        </View>
        <Field
          label={t("signIn.email", lang)}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            setErr("");
          }}
          keyboardType="email-address"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
        />
        <Field
          label={t("signIn.password", lang)}
          value={pass}
          onChangeText={(v) => {
            setPass(v);
            setErr("");
          }}
          error={!!err}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          placeholder={t("signIn.passwordHint", lang)}
          onSubmitEditing={signIn}
          returnKeyType="go"
        />
        {err ? (
          <Txt size={14} weight="600" lh={1.5} color={colors.dangerText} accessibilityRole="alert">
            {err}
          </Txt>
        ) : null}
        {info ? (
          <Txt size={14} weight="600" lh={1.5} color={colors.success}>
            {info}
          </Txt>
        ) : null}
        <Button variant="main" label={t("signIn.go", lang)} onPress={signIn} disabled={!canSign} />
        <Button variant="link" label={t("signIn.forgot", lang)} onPress={forgot} />
      </Enter>
    </AuthShell>
  );
}
