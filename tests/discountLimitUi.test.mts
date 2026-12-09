// W7 on the website: the Team page's "Discount limit" field and the "Discounts waiting" card.
//
// Source checks (the pieces are React screens): the field is where the owner sets it and saves
// the right thing, the card is mounted only for the Owner and Admins and answers through the
// server route, and the editor's hint uses the same limit the server enforces.
//
// Run with tsx: npm run test:discount-ui
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");
let checks = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}

// --- the Team page field -----------------------------------------------------------------------
{
  const tab = read("src/app/(dashboard)/team/SettingsTab.tsx");
  ok(tab.includes("Discount limit (%)") && tab.includes("أقصى خصم (%)"), "Shifts and pay has the Discount limit field, in English and Arabic");
  ok(
    tab.includes("Empty = the clinic's rule (Settings → Price lists).") && tab.includes("فاضي = قاعدة العيادة (الإعدادات ← قوائم الأسعار)."),
    "the field says what empty means, in both languages"
  );
  ok(/discountLimitPercent/.test(tab), "the field edits discountLimitPercent");
  ok(/!staffIsAdmin[\s\S]{0,400}Discount limit/.test(tab), "the field is offered for everyone but the Owner and Admins, who have no limit");

  const kit = read("src/app/(dashboard)/team/profileKit.tsx");
  ok(/discountLimitPercent\?: number \| null/.test(kit), "ProfileStaff carries the limit");
  ok(/discountLimitPercent: number \| null/.test(kit), "PayDraft carries the limit (null = the clinic's rule)");

  const page = read("src/app/(dashboard)/team/page.tsx");
  const save = page.slice(page.indexOf("const savePay = useCallback"), page.indexOf("const savePay = useCallback") + 2500);
  ok(/discountLimitPercent/.test(save), "savePay writes discountLimitPercent");
  ok(/discountLimitPercent[\s\S]{0,200}deleteField\(\)/.test(save), "a blank limit removes the field (deleteField), back to the clinic's rule");
  ok(/discountLimitPercent: typeof d\.discountLimitPercent === "number"/.test(page), "the profile reads the stored limit");
}

// --- the Discounts waiting card ----------------------------------------------------------------
{
  const card = read("src/components/dashboard/DiscountsWaitingCard.tsx");
  ok(/decideDiscount\(/.test(card), "the card answers through decideDiscount (the server route), never a Firestore write");
  ok(!/updateDoc|setDoc|deleteDoc|addDoc/.test(card), "the card never writes Firestore itself (the rules forbid it anyway)");
  ok(/where\("status", "==", "pending"\)/.test(card), "the card lists pending requests only");
  ok(/discount_requests/.test(card), "the card reads discount_requests");
  ok(/length === 0[\s\S]{0,40}return null/.test(card), "no pending requests: the card is not shown at all");
  ok(card.includes("Discounts waiting") && card.includes("Approve") && card.includes("Decline"), "the card's words");
  ok(
    card.includes("This charge changed after the request — ask again.") && card.includes("الحساب اتغير بعد الطلب — اطلب تاني.") && /reason === "rowChanged"/.test(card),
    "a charge that moved after the request says so, in both languages"
  );

  const api = read("src/lib/moneyApi.ts");
  ok(/export function decideDiscount\(/.test(api) && /\/api\/discounts\/decide/.test(api), "decideDiscount posts to /api/discounts/decide");

  for (const rel of ["src/components/dashboard/OwnerHome.tsx", "src/components/dashboard/DesktopDashboard.tsx", "src/components/dashboard/MobileDashboard.tsx"]) {
    const text = read(rel);
    ok(/import DiscountsWaitingCard from "@\/components\/dashboard\/DiscountsWaitingCard"/.test(text), `${rel} imports the card`);
    ok(/isFullAccessRole\(user\?\.role\)\s*&&[^\n]*<DiscountsWaitingCard/.test(text), `${rel} shows the card to the Owner and Admins only`);
  }
}

// --- one toast, not two (review C) -------------------------------------------------------------
{
  const tab = read("src/components/appointments/AppointmentMoneyTab.tsx");
  ok(/updateLedgerRow\(charge\.id, patch, undefined, \{ quiet: true \}\)/.test(tab), "the visit discount loop saves each charge quietly");
  ok(/if \(requested\) tellDiscountRequested\(\);\s*else showToast\(isAr \? "تم الخصم"/.test(tab), "the loop says 'sent to the owner' once, never beside 'Discount applied'");
  ok(/if \(!added\.discountRequested\) showToast/.test(tab), "quick add skips 'Service added' when the discount went to the owner");
  ok(/if \(!saved\.discountRequested\) showToast\(txt\.updateSuccess/.test(read("src/components/PatientFinance.tsx")), "PatientFinance skips 'Updated'");
  ok(/if \(!saved\.discountRequested\) showToast/.test(read("src/app/(dashboard)/finance/page.tsx")), "the finance page skips 'Updated'");
  ok(/if \(!discountRequested\) showToast/.test(read("src/components/clinical-notes/ServiceEditorDrawer.tsx")), "the treatment editor skips its saved toast");
  ok(/payload\.discountRequested === true && !options\.quiet/.test(read("src/lib/moneyApi.ts")), "moneyApi's own toast can be silenced by a loop");
}

// --- the editor's hint uses the person's own limit ---------------------------------------------
{
  const hook = read("src/lib/usePricingPolicy.ts");
  ok(/allowedDiscount\([^)]*ownLimit\)/.test(hook), "usePricingPolicy passes the signed-in person's own limit into allowedDiscount");
  ok(/where\("uid", "==", uid\)/.test(hook), "the own limit comes from the person's own staff row");
  ok(/getClinicDoc\("staff", uid\)/.test(hook), "then by the row whose id is the uid (as the server's actorDiscountLimit)");
  ok(/where\("email", "==", email\)/.test(hook), "then by email (as the server)");
  ok(/linked !== uid/.test(hook), "a row linked to somebody else is not this person's, as on the server");
}

console.log(`discount-ui: ${checks} checks passed`);
