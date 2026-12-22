/**
 * Pictures. The phone takes one, uploads the file to the clinic's own folder in Storage, and then:
 *  - a photo of a treatment is attached to its note by the website (`/api/clinical/procedures`,
 *    action "photos"), which checks the file really sits in that note's folder;
 *  - an x-ray, or a picture taken from the Photos tab, is filed in the patient's gallery
 *    (`patient_media`), exactly as the website's own gallery files it.
 */
import { clinicalNotePhotoPath, expenseReceiptPath, insuranceDocPath, labShadePhotoPath, patientMediaPath, stockPhotoPath } from "@/lib/storagePaths";
import * as ImagePicker from "expo-image-picker";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { Platform } from "react-native";

import { callApi } from "./api";
import { db, storage } from "./firebase";

export type Shot = { uri: string; mime: string; kind: "photo" | "xray" };

/** The camera on a phone (the picture library when the camera is refused); a file chooser in a browser. */
export async function takeShot(kind: Shot["kind"]): Promise<Shot | null> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.7 };
  let result: ImagePicker.ImagePickerResult;
  if (Platform.OS === "web") result = await ImagePicker.launchImageLibraryAsync(options);
  else {
    const camera = await ImagePicker.requestCameraPermissionsAsync();
    result = camera.granted ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  }
  const asset = result.canceled ? null : result.assets[0];
  return asset ? { uri: asset.uri, mime: asset.mimeType || "image/jpeg", kind } : null;
}

const extOf = (mime: string) => (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");

async function upload(path: string, shot: Shot): Promise<string> {
  const blob = await (await fetch(shot.uri)).blob();
  const file = ref(storage, path);
  await uploadBytes(file, blob, { contentType: shot.mime });
  return getDownloadURL(file);
}

/** Attach photos to a saved treatment. Throws when any of it did not go through. */
export async function attachNotePhotos(clinicId: string, noteId: string, shots: Shot[]): Promise<void> {
  if (!shots.length) return;
  const add: Array<{ url: string; path: string }> = [];
  for (const shot of shots) {
    const path = clinicalNotePhotoPath(clinicId, noteId, extOf(shot.mime));
    add.push({ url: await upload(path, shot), path });
  }
  const res = await callApi("/api/clinical/procedures", { action: "photos", clinicId, noteId, add });
  if (!res.ok) throw new Error("photos not attached");
}

/** File one picture in the patient's gallery. Throws when it did not go through. */
export async function filePatientMedia(clinicId: string, patient: { id: string; name: string }, shot: Shot, by: string, label = ""): Promise<void> {
  const path = patientMediaPath(clinicId, patient.id, extOf(shot.mime));
  const url = await upload(path, shot);
  await addDoc(collection(db, "clinics", clinicId, "patient_media"), {
    patientId: patient.id,
    patientName: patient.name,
    url,
    filename: path.split("/").pop() || "picture.jpg",
    category: shot.kind === "xray" ? "X-Ray" : "Clinical Photo",
    notes: label,
    uploadedBy: by || "Staff",
    createdAt: serverTimestamp(),
  });
}

/** The shade photo of a lab order, taken before it leaves. Throws when it did not go through. */
export async function attachShadePhoto(clinicId: string, caseId: string, shot: Shot): Promise<void> {
  const path = labShadePhotoPath(clinicId, caseId, Date.now(), extOf(shot.mime));
  const url = await upload(path, shot);
  const res = await callApi("/api/lab/cases", { clinicId, action: "photo", caseId, kind: "shade", path, url });
  if (!res.ok) throw new Error("shade photo not attached");
}

/** An expense's receipt photo, put in the clinic's receipts folder for /api/finance/ledger. */
export async function uploadExpenseReceipt(clinicId: string, shot: Shot): Promise<{ receiptId: string; path: string; url: string }> {
  // Not lib/receiptScan's newReceiptId: crypto.getRandomValues is not on every phone.
  const receiptId = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const path = expenseReceiptPath(clinicId, receiptId, `receipt.${extOf(shot.mime)}`);
  return { receiptId, path, url: await upload(path, shot) };
}

/** An insurer's approval paper, put where /api/insurance/read reads it (lib/storagePaths insuranceDocPath). */
export async function uploadApprovalPaper(clinicId: string, shot: Shot): Promise<{ docId: string; docPath: string }> {
  const docId = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 12)}`;
  const docPath = insuranceDocPath(clinicId, docId, `approval.${extOf(shot.mime)}`);
  await upload(docPath, shot);
  return { docId, docPath };
}

/** A stock photo (a drawer as it looks open, an item, a brand's box, a delivery's invoice): uploaded to the clinic's stock folder, as the website's stock page does. */
export async function uploadStockPhoto(clinicId: string, kind: "drawer" | "item" | "variant" | "invoice", id: string, shot: Shot): Promise<string> {
  return upload(stockPhotoPath(clinicId, kind, id, extOf(shot.mime)), shot);
}
