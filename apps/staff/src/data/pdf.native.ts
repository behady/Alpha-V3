/** A page of HTML as a PDF, made by the phone itself (Android's own print engine). Base64, no file kept by us. */
import * as Print from "expo-print";

export async function htmlToPdfBase64(html: string): Promise<string> {
  const made = await Print.printToFileAsync({ html, base64: true });
  if (!made.base64) throw new Error("no pdf");
  return made.base64;
}
