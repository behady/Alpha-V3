/**
 * Marketing analysis, run by hand: builds one clinic's last 12 months from the live data and prints
 * one month — the totals ladder, each source, each campaign and ad.
 *
 *   npx tsx scripts/marketing-analysis-dry-run.mts --clinic=<id> --month=YYYY-MM           # reads only
 *   npx tsx scripts/marketing-analysis-dry-run.mts --clinic=<id> --month=YYYY-MM --debug   # + the hand-count cross-check
 *   npx tsx scripts/marketing-analysis-dry-run.mts --clinic=<id> --month=YYYY-MM --write   # demo + Alpha Dental only
 *
 * Without --write NOTHING is written. --write stores the 12 month summaries and `settings/ad_sources`
 * (never AI advice, never Meta), and is refused for every clinic but the demo clinic and Alpha Dental
 * while the feature is in development.
 *
 * --debug prints what a hand count of the month sees, so the two can be compared honestly: the
 * analysis counts PEOPLE WHO ARRIVED in the month and how far they got; a hand count usually counts
 * BOOKINGS MADE in the month (by anyone, whenever they arrived).
 *
 * Uses the .env.local admin credentials and the named "default" database, like every script here.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The only clinics --write may touch while the feature is in development (controller ruling 3). */
const WRITE_ALLOWED = new Set(["Tbog4tv8bA4E0BqO6NWF", "SmtW6r6jKaFhfRWYcxsG"]);

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const CLINIC = typeof args.clinic === "string" ? args.clinic.trim() : "";
const MONTH = typeof args.month === "string" ? args.month.trim() : "";
const WRITE = args.write === true;
const DEBUG = args.debug === true;

if (!CLINIC || !/^\d{4}-\d{2}$/.test(MONTH)) {
  console.error("Usage: npx tsx scripts/marketing-analysis-dry-run.mts --clinic=<id> --month=YYYY-MM [--debug] [--write]");
  process.exit(1);
}
if (WRITE && !WRITE_ALLOWED.has(CLINIC)) {
  console.error(`Refused: --write is allowed only for ${[...WRITE_ALLOWED].join(" and ")}. Run without --write for a dry run.`);
  process.exit(1);
}

for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq === -1) continue;
  const key = trimmed.slice(0, eq).trim();
  if (!process.env[key]) process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
}

const { Timestamp } = await import("firebase-admin/firestore");
const { adminDb } = await import("../src/lib/firebaseAdmin");
const { chatPhone, loadAdSources, loadAnalysisInput, monthsEndingAt, rebuildClinic, refreshAdSources } = await import("../src/lib/marketing/analysisServer");
const { buildPeople } = await import("../src/lib/marketing/people");
const { hasAttended } = await import("../src/lib/appointmentStages");
const { phoneMatchKey } = await import("../src/lib/patientPhone");
const { cairoInstant } = await import("../src/lib/callReminders");
const { usageDay } = await import("../src/lib/usage");
type Ladder = import("../src/lib/marketing/analysisTypes").Ladder;
type Person = import("../src/lib/marketing/analysisTypes").Person;

const now = Date.now();
const today = usageDay(new Date(now));
const lastMonths = monthsEndingAt(today.slice(0, 7), 12);
if (!lastMonths.includes(MONTH)) {
  console.error(`--month must be one of the last 12 months: ${lastMonths[0]} … ${lastMonths[lastMonths.length - 1]}`);
  process.exit(1);
}

const built = await rebuildClinic(CLINIC, { months: 12, now, write: WRITE });
const m = built.find((x) => x.month === MONTH)!;
const adCount = WRITE ? await refreshAdSources(CLINIC, today) : (await loadAdSources(CLINIC, today)).length;

// --- The month ---------------------------------------------------------------------------------------
const money = (n: number) => Math.round(n).toLocaleString("en-US");
const HEAD = `${"".padEnd(44)}${["people", "talked", "booked", "came", "paid", "money", "spend"].map((h) => h.padStart(9)).join("")}`;
function line(label: string, l: Ladder): string {
  const cells = [l.people, l.talkedBack, l.booked, l.came, l.paid].map((n) => String(n).padStart(9));
  const spend = l.spend === null ? "—" : money(l.spend);
  return `${label.slice(0, 43).padEnd(44)}${cells.join("")}${money(l.money).padStart(9)}${spend.padStart(9)}`;
}

console.log(`\nMarketing analysis — clinic ${CLINIC}, month ${MONTH}`);
console.log(WRITE ? `WRITTEN: ${built.length} month summaries + settings/ad_sources (${adCount} ads)` : "DRY RUN: nothing written");
console.log(`Currency: account ${m.currency.account ?? "—"}, rate ${m.currency.rate ?? "—"} · Meta connected: ${m.metaConnected ? "yes" : "no"}`);
console.log(`New patients this month: ${m.all.newPatients} (no source: ${m.all.unknownSource}) · ads seen in 60 days: ${adCount}`);
console.log(`Grades (new people): hot ${m.all.totals.hot}, warm ${m.all.totals.warm}, cold ${m.all.totals.cold}\n`);
console.log(HEAD);
console.log(line("TOTAL new people", m.all.totals));
console.log(line("Already our patients (not in the total)", m.all.returning));
console.log("\nBy source");
for (const s of m.all.sources) {
  console.log(line(`  ${s.source}`, s.ladder));
  for (const c of s.campaigns) {
    if (c.ads.length !== 1 || c.ads[0].name !== c.name) console.log(line(`    [campaign] ${c.name}`, c.ladder));
    // The id first: two ads often share a headline, and a long headline is cut.
    for (const a of c.ads) console.log(line(`      ${a.adId ? `…${a.adId.slice(-6)} ` : ""}${a.name}`, a.ladder));
  }
}
const branchIds = Object.keys(m.branches);
if (branchIds.length) {
  console.log("\nBy branch");
  for (const id of branchIds) console.log(line(`  ${id}`, m.branches[id].totals));
}
console.log("\nMonths built (new people / came / money):");
console.log(built.map((x) => `  ${x.month}: ${x.all.totals.people} / ${x.all.totals.came} / ${money(x.all.totals.money)}`).join("\n"));

// --- --debug: what a hand count of the month sees -----------------------------------------------------
if (DEBUG) {
  const [y, mo] = MONTH.split("-").map(Number);
  const next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  const startMs = cairoInstant(`${MONTH}-01`, "00:00").getTime();
  const endMs = cairoInstant(`${next}-01`, "00:00").getTime();
  const col = (p: string) => adminDb().collection("clinics").doc(CLINIC).collection(p);

  const [loaded, made, dated, chatBooked] = await Promise.all([
    loadAnalysisInput(CLINIC, `${lastMonths[0]}-01`),
    col("appointments").where("createdAt", ">=", Timestamp.fromMillis(startMs)).where("createdAt", "<", Timestamp.fromMillis(endMs)).select("patientId", "source", "status", "date").get(),
    col("appointments").where("date", ">=", `${MONTH}-01`).where("date", "<", `${next}-01`).select("patientId", "status").get(),
    col("whatsapp_conversations").where("outcomeAt", ">=", startMs).where("outcomeAt", "<", endMs).select("outcome", "claimedPhone").get(),
  ]);
  const people = buildPeople(loaded.input);
  const phoneKey = (raw: string) => { const k = phoneMatchKey(raw); return k.length >= 7 ? k : ""; };
  const leadPhone = new Map(loaded.input.leads.map((l) => [l.id, l.phone]));
  const patientPhone = new Map(loaded.input.patients.map((p) => [p.id, p.phone]));
  // The person a patient / a phone counts as: the new one first (that is the one in the totals).
  const byPatient = new Map<string, Person>();
  const byPhone = new Map<string, Person>();
  const remember = <K,>(map: Map<K, Person>, k: K, p: Person) => { const prev = map.get(k); if (!prev || (prev.returning && !p.returning)) map.set(k, p); };
  const phonesOf = (p: Person): string[] => {
    const out = [p.key.startsWith("lead:") ? leadPhone.get(p.key.slice(5)) ?? "" : "", p.patientId ? patientPhone.get(p.patientId) ?? "" : ""];
    return [...new Set(out.map(phoneKey).filter(Boolean))];
  };
  for (const p of people) {
    if (p.patientId) remember(byPatient, p.patientId, p);
    for (const k of phonesOf(p)) remember(byPhone, k, p);
  }
  /** Where a set of people sits in the analysis: arrived this month (new / already a patient), earlier, or not a person. */
  const where = (list: Array<Person | undefined>) => {
    const t = { thisMonthNew: 0, thisMonthReturning: 0, earlier: 0, later: 0, none: 0 };
    for (const p of list) {
      if (!p) t.none += 1;
      else if (p.month === MONTH && p.returning) t.thisMonthReturning += 1;
      else if (p.month === MONTH) t.thisMonthNew += 1;
      else if (p.month < MONTH) t.earlier += 1;
      else t.later += 1;
    }
    return `arrived ${MONTH}: ${t.thisMonthNew} new + ${t.thisMonthReturning} already patients · arrived earlier: ${t.earlier} · later: ${t.later} · not a person: ${t.none}`;
  };
  const count = (rows: string[]) => Object.entries(rows.reduce<Record<string, number>>((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(", ");

  console.log(`\n=== DEBUG: ${MONTH} as a hand count sees it ===`);
  const madeRows = made.docs.map((d) => d.data());
  const botRows = madeRows.filter((r) => r.source === "whatsapp_bot");
  const madePatients = [...new Set(madeRows.map((r) => String(r.patientId || "")).filter(Boolean))];
  const botPatients = [...new Set(botRows.map((r) => String(r.patientId || "")).filter(Boolean))];
  console.log(`A. Appointments CREATED in ${MONTH} (still in the calendar): ${madeRows.length} (bot ${botRows.length}) · people ${madePatients.length} (bot ${botPatients.length})`);
  console.log(`   bot statuses: ${count(botRows.map((r) => String(r.status || "—")))}`);
  console.log(`   bot appointment months: ${count(botRows.map((r) => String(r.date || "").slice(0, 7) || "—"))}`);
  console.log(`   bot people → ${where(botPatients.map((id) => byPatient.get(id)))}`);
  console.log(`   all people → ${where(madePatients.map((id) => byPatient.get(id)))}`);

  const attendedPatients = [...new Set(dated.docs.map((d) => d.data()).filter((r) => hasAttended(String(r.status || ""))).map((r) => String(r.patientId || "")).filter(Boolean))];
  console.log(`B. People with an ATTENDED appointment dated in ${MONTH}: ${attendedPatients.length}`);
  console.log(`   → ${where(attendedPatients.map((id) => byPatient.get(id)))}`);

  const chatKeys = chatBooked.docs.filter((d) => d.data().outcome === "booked").map((d) => phoneKey(chatPhone(d.id, d.data()))).filter(Boolean);
  const botPatientPhones = new Set(botPatients.map((id) => phoneKey(patientPhone.get(id) ?? "")).filter(Boolean));
  console.log(`C. Chats whose outcome "booked" was set in ${MONTH}: ${chatKeys.length} (outcome holds the LAST result only; a later hand-off overwrites it)`);
  console.log(`   → ${where(chatKeys.map((k) => byPhone.get(k)))}`);
  console.log(`   with no bot appointment made in ${MONTH} still in the calendar (deleted by the desk, or booked earlier): ${chatKeys.filter((k) => !botPatientPhones.has(k)).length}`);

  // Why each new person of the month counts as booked / came (the first reason that holds).
  const chatBookedPhones = new Set(loaded.input.conversations.filter((c) => c.outcome === "booked").map((c) => phoneKey(c.key)).filter(Boolean));
  const apptsOf = new Map<string, Array<{ date: string; status: string }>>();
  for (const a of loaded.input.appointments) apptsOf.set(a.patientId, [...(apptsOf.get(a.patientId) ?? []), a]);
  const leadStage = new Map(loaded.input.leads.map((l) => [l.id, l.stage ?? ""]));
  const fresh = people.filter((p) => p.month === MONTH && !p.returning);
  const bookedWhy = fresh.filter((p) => p.booked || p.came || p.paid).map((p) => {
    const appts = p.patientId ? apptsOf.get(p.patientId) ?? [] : [];
    if (appts.some((a) => a.date >= p.day)) return "appointment";
    if (phonesOf(p).some((k) => chatBookedPhones.has(k))) return "chat outcome only";
    if (p.key.startsWith("lead:") && ["booked", "won"].includes(leadStage.get(p.key.slice(5)) ?? "")) return "lead stage only";
    return "came/paid without a booking";
  });
  const cameWhy = fresh.filter((p) => p.came || p.paid).map((p) => {
    const appts = p.patientId ? apptsOf.get(p.patientId) ?? [] : [];
    return appts.some((a) => a.date >= p.day && hasAttended(a.status)) ? "attended appointment" : "ledger row only (no check-in)";
  });
  console.log(`D. New people of ${MONTH}: ${fresh.length} (from a lead ${fresh.filter((p) => p.key.startsWith("lead:")).length}, came directly ${fresh.filter((p) => p.key.startsWith("patient:")).length})`);
  console.log(`   booked ${bookedWhy.length}: ${count(bookedWhy)}`);
  console.log(`   came ${cameWhy.length}: ${count(cameWhy)}`);
  console.log(`   sources of those who came: ${count(fresh.filter((p) => p.came || p.paid).map((p) => p.source))}`);
}

process.exit(0);
