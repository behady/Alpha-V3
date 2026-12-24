/**
 * The 29 points of the lateral ceph: what each one is called and where to tap for it.
 *
 * The names stay in English in both languages, because that is what an Egyptian orthodontist says
 * at the chair ("Sella", "A point"). Only the one-line hint is translated: it is what the dentist
 * reads while placing a point by hand, so it says where to tap in plain words.
 */
import { CEPH_LANDMARK_IDS } from "./types";
import type { CephLandmarkId } from "./types";

export type CephLandmarkGroup = "cranial" | "maxilla" | "mandible" | "teeth" | "soft";

export type CephLandmarkInfo = {
  id: CephLandmarkId;
  en: string;
  ar: string;
  hintEn: string;
  hintAr: string;
  group: CephLandmarkGroup;
};

type Entry = { name: string; hintEn: string; hintAr: string; group: CephLandmarkGroup };

const INFO: Record<CephLandmarkId, Entry> = {
  S: {
    name: "Sella", group: "cranial",
    hintEn: "The centre of the sella turcica (the pituitary fossa).",
    hintAr: "نص حفرة الـ sella turcica.",
  },
  N: {
    name: "Nasion", group: "cranial",
    hintEn: "The most forward point of the suture between the frontal and nasal bones.",
    hintAr: "أبعد نقطة قدام في الـ suture بين عضمة الجبهة وعضمة الأنف.",
  },
  Or: {
    name: "Orbitale", group: "cranial",
    hintEn: "The lowest point on the lower rim of the orbit.",
    hintAr: "أوطى نقطة في الحافة السفلية للـ orbit.",
  },
  Po: {
    name: "Porion", group: "cranial",
    hintEn: "The top of the ear canal (external auditory meatus).",
    hintAr: "أعلى نقطة في فتحة الودن (external auditory meatus).",
  },
  ANS: {
    name: "Anterior nasal spine", group: "maxilla",
    hintEn: "The front tip of the anterior nasal spine.",
    hintAr: "الطرف الأمامي للـ anterior nasal spine.",
  },
  PNS: {
    name: "Posterior nasal spine", group: "maxilla",
    hintEn: "The back tip of the hard palate.",
    hintAr: "آخر نقطة ورا في الـ hard palate.",
  },
  A: {
    name: "A point", group: "maxilla",
    hintEn: "The deepest point of the bone curve between ANS and the upper incisor.",
    hintAr: "أعمق نقطة في تقعّر العضم بين ANS والقاطع العلوي.",
  },
  B: {
    name: "B point", group: "mandible",
    hintEn: "The deepest point of the bone curve between the lower incisor and the chin.",
    hintAr: "أعمق نقطة في تقعّر العضم بين القاطع السفلي والدقن.",
  },
  Pog: {
    name: "Pogonion", group: "mandible",
    hintEn: "The most forward point of the bony chin.",
    hintAr: "أبرز نقطة قدام في عضمة الدقن.",
  },
  Gn: {
    name: "Gnathion", group: "mandible",
    hintEn: "On the chin outline, midway between Pog and Me.",
    hintAr: "على حدود عضمة الدقن، في النص بين Pog و Me.",
  },
  Me: {
    name: "Menton", group: "mandible",
    hintEn: "The lowest point of the chin (symphysis).",
    hintAr: "أوطى نقطة في عضمة الدقن (symphysis).",
  },
  Go: {
    name: "Gonion", group: "mandible",
    hintEn: "On the angle of the mandible, in the middle of its curve.",
    hintAr: "على زاوية الفك السفلي، في نص المنحنى.",
  },
  Ar: {
    name: "Articulare", group: "mandible",
    hintEn: "Where the back edge of the ramus crosses the shadow of the cranial base.",
    hintAr: "تقاطع الحافة الخلفية للـ ramus مع ظل قاعدة الجمجمة.",
  },
  Co: {
    name: "Condylion", group: "mandible",
    hintEn: "The highest, most posterior point of the condyle head.",
    hintAr: "أعلى نقطة ورا في رأس الـ condyle.",
  },
  R: {
    name: "Ramus point", group: "mandible",
    hintEn: "On the back edge of the ramus, at its most posterior point.",
    hintAr: "على الحافة الخلفية للـ ramus، عند أبعد نقطة ورا.",
  },
  U1T: {
    name: "Upper incisor tip", group: "teeth",
    hintEn: "The incisal edge of the most forward upper central incisor.",
    hintAr: "طرف القاطع العلوي الأبرز لقدام.",
  },
  U1A: {
    name: "Upper incisor apex", group: "teeth",
    hintEn: "The root tip of that same upper incisor.",
    hintAr: "نهاية جذر نفس القاطع العلوي.",
  },
  L1T: {
    name: "Lower incisor tip", group: "teeth",
    hintEn: "The incisal edge of the most forward lower central incisor.",
    hintAr: "طرف القاطع السفلي الأبرز لقدام.",
  },
  L1A: {
    name: "Lower incisor apex", group: "teeth",
    hintEn: "The root tip of that same lower incisor.",
    hintAr: "نهاية جذر نفس القاطع السفلي.",
  },
  U6: {
    name: "Upper first molar", group: "teeth",
    hintEn: "The tip of the mesial cusp of the upper first molar.",
    hintAr: "طرف الـ mesial cusp في الضرس 6 العلوي.",
  },
  L6: {
    name: "Lower first molar", group: "teeth",
    hintEn: "The tip of the mesial cusp of the lower first molar.",
    hintAr: "طرف الـ mesial cusp في الضرس 6 السفلي.",
  },
  U5: {
    name: "Upper second premolar", group: "teeth",
    hintEn: "The cusp tip of the upper second premolar.",
    hintAr: "طرف الـ cusp في الضرس 5 العلوي.",
  },
  L5: {
    name: "Lower second premolar", group: "teeth",
    hintEn: "The cusp tip of the lower second premolar.",
    hintAr: "طرف الـ cusp في الضرس 5 السفلي.",
  },
  Ns: {
    name: "Soft-tissue nasion", group: "soft",
    hintEn: "The deepest point of the skin curve between the forehead and the nose.",
    hintAr: "أعمق نقطة في الجلد بين الجبهة والأنف.",
  },
  Prn: {
    name: "Pronasale", group: "soft",
    hintEn: "The tip of the nose.",
    hintAr: "طرف الأنف.",
  },
  Sn: {
    name: "Subnasale", group: "soft",
    hintEn: "Where the base of the nose meets the upper lip.",
    hintAr: "نقطة التقاء قاعدة الأنف بالشفة العليا.",
  },
  Ls: {
    name: "Labrale superius", group: "soft",
    hintEn: "The most forward point of the upper lip.",
    hintAr: "أبرز نقطة قدام في الشفة العليا.",
  },
  Li: {
    name: "Labrale inferius", group: "soft",
    hintEn: "The most forward point of the lower lip.",
    hintAr: "أبرز نقطة قدام في الشفة السفلية.",
  },
  Pogs: {
    name: "Soft-tissue pogonion", group: "soft",
    hintEn: "The most forward point of the soft-tissue chin.",
    hintAr: "أبرز نقطة قدام في جلد الدقن.",
  },
};

function toInfo(id: CephLandmarkId): CephLandmarkInfo {
  const entry = INFO[id];
  return { id, en: entry.name, ar: entry.name, hintEn: entry.hintEn, hintAr: entry.hintAr, group: entry.group };
}

/** Every landmark, in exactly the order of CEPH_LANDMARK_IDS (the order they are shown and asked for). */
export const CEPH_LANDMARKS: CephLandmarkInfo[] = CEPH_LANDMARK_IDS.map(toInfo);

const BY_ID = new Map<string, CephLandmarkInfo>(CEPH_LANDMARKS.map((info) => [info.id, info]));

export function landmarkInfo(id: CephLandmarkId): CephLandmarkInfo {
  // A stored case can carry an id this build does not know (an older or newer model): show the bare
  // id instead of crashing the film view.
  return BY_ID.get(id) || { id, en: String(id), ar: String(id), hintEn: "", hintAr: "", group: "cranial" };
}
