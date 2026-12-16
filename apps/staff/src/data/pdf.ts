/**
 * A browser has no way to make the PDF the phone makes (pdf.native.ts). With the local emulators it
 * hands back a tiny stand-in file so the screens can be checked; anywhere else it refuses.
 */
export async function htmlToPdfBase64(html: string): Promise<string> {
  if (process.env.EXPO_PUBLIC_EMULATORS !== "1" || !html) throw new Error("no pdf in a browser");
  return btoa("%PDF-1.4\n% stand-in made by the local check, not a real plan sheet\n%%EOF\n");
}
