import { NextResponse } from "next/server";
import { Timestamp, type Query } from "firebase-admin/firestore";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { adminDb } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";
import { cairoDayStart, cairoNextDayStart, visibleToCaller } from "@/lib/history";
import { historyRows } from "@/lib/server/history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE = 50;
const SCAN = 100;
const MAX_ROUNDS = 6;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

type Row = Record<string, unknown> & { id: string };

/**
 * The clinic's history, newest first, 50 rows a page. Owner and admins (and platform
 * superadmins) only: reception and dentists never see it — the same gate as the Settings entry,
 * enforced here because the menu hiding a link protects nothing.
 *
 * GET /api/history?clinicId=&day=|from=&to=&byUid=&patientId=&kind=&area=&cursor=
 *
 * Firestore is asked one equality at most (patient, else person, else area, else kind) plus the
 * date as a range on `at`, ordered by `at` — the five composite indexes in firestore.indexes.json.
 * Any further filter is applied here, scanning up to MAX_ROUNDS * SCAN rows for a page.
 *
 * `find=<text>` instead answers the screen's patient search: up to 8 patients whose name starts
 * with the text. `people=1` adds the clinic's team (uid + name) for the person filter.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const clinicId = (url.searchParams.get("clinicId") || "").trim();
    if (!clinicId || !ID.test(clinicId)) {
      return NextResponse.json({ ok: false, error: "clinicId is required" }, { status: 400 });
    }
    // Owner or Admin of THIS clinic, or a platform superadmin (requireStaffUser resolves the role
    // for the clinic named; isFullAccessRole is Owner/Admin). allowInactive on purpose: a paused or
    // lapsed clinic's owner may still read what happened in it; this route writes nothing.
    const auth = await requireAdminUser(request, clinicId, { allowInactive: true });
    if (!auth.ok) return auth.response;
    const callerIsSuperAdmin = auth.isSuperAdmin === true;

    const db = adminDb();
    const clinic = db.collection("clinics").doc(clinicId);

    // A name prefix, Arabic or English: control and direction marks removed, never an error.
    const find = (url.searchParams.get("find") || "")
      .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069\uf8ff]/g, "")
      .trim()
      .slice(0, 60);
    if (url.searchParams.has("find")) {
      if (!find) return NextResponse.json({ ok: true, patients: [] });
      try {
        const snap = await clinic.collection("patients").orderBy("name").startAt(find).endAt(`${find}\uf8ff`).limit(8).get();
        return NextResponse.json({
          ok: true,
          patients: snap.docs.map((d) => ({ id: d.id, name: String(d.data().name || "") })),
        });
      } catch (error) {
        reportServerError("history (patient search)", error);
        return NextResponse.json({ ok: true, patients: [] });
      }
    }

    const param = (key: string) => {
      const v = (url.searchParams.get(key) || "").trim();
      return v && ID.test(v) ? v : null;
    };
    const day = (url.searchParams.get("day") || "").trim();
    const from = DAY.test(day) ? day : (url.searchParams.get("from") || "").trim();
    const to = DAY.test(day) ? day : (url.searchParams.get("to") || "").trim();
    const filters: Array<[string, string]> = [];
    for (const key of ["patientId", "byUid", "area", "kind"]) {
      const v = param(key);
      if (v) filters.push([key, v]);
    }

    let query: Query = historyRows(clinicId);
    const [first, ...rest] = filters;
    if (first) query = query.where(first[0], "==", first[1]);
    const start = DAY.test(from) ? cairoDayStart(from) : null;
    const end = DAY.test(to) ? cairoNextDayStart(to) : null;
    if (start) query = query.where("at", ">=", Timestamp.fromDate(start));
    if (end) query = query.where("at", "<", Timestamp.fromDate(end));
    query = query.orderBy("at", "desc");

    const cursor = param("cursor");
    if (cursor) {
      const snap = await historyRows(clinicId).doc(cursor).get();
      if (snap.exists) query = query.startAfter(snap);
    }

    const rows: Row[] = [];
    let last: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    let more = true;
    scan: for (let round = 0; round < MAX_ROUNDS; round++) {
      const page: FirebaseFirestore.QuerySnapshot = await (last ? query.startAfter(last) : query).limit(SCAN).get();
      for (let i = 0; i < page.docs.length; i++) {
        const doc: FirebaseFirestore.QueryDocumentSnapshot = page.docs[i];
        last = doc;
        const data = doc.data();
        if (!rest.every(([k, v]) => data[k] === v)) continue;
        // A superadmin's own rows are for superadmins only; a skipped row never fills the page.
        if (!visibleToCaller(data, callerIsSuperAdmin)) continue;
        const at = data.at as Timestamp | undefined;
        // The watcher's diagnostic field (raw authType / authId, event ids) is for the platform,
        // never for a clinic.
        const { watch, ...shown } = data;
        rows.push({ ...(callerIsSuperAdmin && watch !== undefined ? { watch } : {}), ...shown, id: doc.id, at: at?.toMillis?.() ?? null });
        if (rows.length >= PAGE) {
          more = i < page.docs.length - 1 || page.docs.length === SCAN;
          break scan;
        }
      }
      if (page.docs.length < SCAN) {
        more = false;
        break;
      }
    }

    let people: Array<{ uid: string; name: string }> | undefined;
    if (url.searchParams.get("people") === "1") {
      const staff = await clinic.collection("staff").limit(300).get();
      const seen = new Map<string, string>();
      for (const d of staff.docs) {
        const s = d.data();
        const uid = typeof s.uid === "string" ? s.uid : "";
        const name = typeof s.name === "string" ? s.name.trim() : "";
        if (uid && name && !seen.has(uid)) seen.set(uid, name);
      }
      // Never offer a platform superadmin's name to the clinic as a person to filter by.
      if (!callerIsSuperAdmin && seen.size > 0) {
        const supers = await db.collection("users").where("isSuperAdmin", "in", [true, "true"]).get();
        for (const d of supers.docs) seen.delete(d.id);
        for (const [uid] of seen) if (staff.docs.some((d) => d.data().uid === uid && String(d.data().role || "").toLowerCase() === "superadmin")) seen.delete(uid);
      }
      people = Array.from(seen, ([uid, name]) => ({ uid, name })).sort((a, b) => a.name.localeCompare(b.name));
    }

    return NextResponse.json({
      ok: true,
      rows,
      // Where the next page starts: the last row looked at, whether or not it matched.
      cursor: more && last ? last.id : null,
      ...(people ? { people } : {}),
    });
  } catch (error) {
    reportServerError("history (read)", error);
    return NextResponse.json({ ok: false, error: "Could not load the history." }, { status: 500 });
  }
}
