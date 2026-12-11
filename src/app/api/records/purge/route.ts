import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdminUser } from "@/lib/apiStaffAuth";
import { logActivityServer } from "@/lib/server/systemLog";
import { writeHistory } from "@/lib/server/history";
import { areaForCollection, patientOfDoc, neutralLabel } from "@/lib/history";
import { reportServerError } from "@/lib/server/reportError";
import { checkNotCascadeChild, logModuleFor } from "@/lib/recycleBin";
import { binCollection, binEntry, binPayload, closeEntries } from "@/lib/server/recycleBinStore";

/**
 * "Delete permanently" — the answer to an erasure request.
 *
 * Admin-only, and deliberately a deliberate act rather than a timer. Nothing in this feature
 * expires on its own: an automatic sweep would be an untriggered permanent delete of what is, by
 * then, the only remaining copy of a patient record, and thirty days is the wrong number for a
 * system whose retention obligations are measured in years. The bin shows an expiry date as
 * guidance; only this route actually removes anything.
 *
 * What it does NOT do is delete the image files themselves. One stored object can be referenced by
 * several records — duplicating a media item copies the link without re-uploading — so deleting
 * bytes on the strength of one record would blank an image still in use elsewhere. The object
 * paths are copied to `storage_orphans` first, because after this the bin entry was the last
 * document anywhere that named them, and "orphaned but named" is recoverable while "orphaned and
 * unnamed" is not.
 *
 * POST { clinicId, entryId }
 */

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const clinicId = typeof body?.clinicId === "string" ? body.clinicId.trim() : "";
    const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";

    if (!clinicId || !entryId) {
      return NextResponse.json({ ok: false, error: "clinicId and entryId are required" }, { status: 400 });
    }

    const auth = await requireAdminUser(request, clinicId);
    if (!auth.ok) return auth.response;

    const ref = binEntry(entryId);
    const snap = await ref.get();
    const entry = snap.data();
    if (!snap.exists || !entry) {
      return NextResponse.json({ ok: false, error: "That entry no longer exists." }, { status: 404 });
    }
    if (entry.clinicId !== clinicId) {
      return NextResponse.json({ ok: false, error: "That entry belongs to another clinic." }, { status: 403 });
    }
    const notChild = checkNotCascadeChild(entry);
    if (notChild !== true) {
      return NextResponse.json({ ok: false, error: notChild.error, reason: notChild.reason }, { status: notChild.status });
    }

    // Records binned as children of this one (an approval's treatment rows, a patient's whole file)
    // are never listed on their own, so they go with it rather than lingering where nobody can
    // reach them — and the files they name are recorded with the parent's.
    const children = (await binCollection().where("cascadeOf", "==", entryId).get()).docs.filter((c) => c.data().clinicId === clinicId);
    const paths: string[] = [
      ...new Set([
        ...(Array.isArray(entry.storagePaths) ? entry.storagePaths : []),
        ...children.flatMap((c) => (Array.isArray(c.data().storagePaths) ? (c.data().storagePaths as string[]) : [])),
      ]),
    ];
    if (paths.length > 0) {
      await adminDb().collection("storage_orphans").add({
        clinicId,
        collection: entry.collection ?? null,
        documentId: entry.documentId ?? null,
        storagePaths: paths,
        recordedAt: FieldValue.serverTimestamp(),
        via: "records/purge",
      });
    }

    // The saved copy, read before it goes, so the history can say whose record it was.
    const purged = (await binPayload(entryId)
      .get()
      .then((s) => (s.data()?.snapshot ?? null) as Record<string, unknown> | null)
      .catch(() => null)) ?? {};
    const purgedCollection = String(entry.collection || "");

    // Children and parent in one commit: a purge that stopped halfway would strand children no
    // screen lists and no route will take on their own.
    await closeEntries(
      [...children.map((c) => ({ id: c.id, data: c.data() })), { id: entryId, data: entry }],
      "purged",
      { purgedByUid: auth.uid },
    );

    await writeHistory({
      clinicId,
      kind: "change",
      action: "purge",
      area: areaForCollection(purgedCollection, purged),
      collection: purgedCollection || null,
      docId: String(entry.documentId || "") || null,
      patientId: patientOfDoc(purgedCollection, String(entry.documentId || ""), purged).id,
      patientName: patientOfDoc(purgedCollection, String(entry.documentId || ""), purged).name,
      label: neutralLabel(purgedCollection, purged),
      by: { uid: auth.uid, name: auth.name, role: auth.isSuperAdmin ? "superadmin" : auth.role },
      via: "records/purge",
      source: "server",
      changes: children.length ? [{ field: "linkedRecords", from: children.length, to: null }] : [],
    });

    await logActivityServer({
      clinicId,
      user: { uid: auth.uid, name: auth.name, role: auth.role },
      action: "Record Permanently Deleted",
      details: `Purged ${entry.collection}/${entry.documentId} (${entry.label || "record"})${children.length ? ` with ${children.length} linked record(s)` : ""} from Recently Deleted`,
      severity: "CRITICAL",
      module: logModuleFor([String(entry.collection || "")]),
    });

    return NextResponse.json({ ok: true, filesRetained: paths.length });
  } catch (error: unknown) {
    reportServerError("records/purge failed", error);
    const message = error instanceof Error ? error.message : "Purge failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
