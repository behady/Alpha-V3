// The desk app's Stock page (apps/staff/src/logic/desk/stock.ts): what the cupboard list shows, what
// a count sends, how an edit becomes the website's two patches, and what a delivery posts.
// Pure functions only, no emulator. The server it talks to is pinned by tests/stockRoute.test.mts.
import assert from "node:assert/strict";

import { mayUseDeskApp } from "../../apps/staff/src/logic/access";
import { deskPages } from "../../apps/staff/src/logic/desk/pages";
import * as stock from "../../apps/staff/src/logic/desk/stock";
import type { StockSnapshot } from "../../src/lib/stock/types";

const drawer = (id: string, code: string, nameEn: string, order: number, extra: Record<string, unknown> = {}) => ({
  id, code, roomCode: code.split("-")[0], roomEn: code.startsWith("SR") ? "Store" : "Clinic 1", roomAr: code.startsWith("SR") ? "المخزن" : "عيادة 1",
  cabinetLetter: code.split("-")[1][0], cabinetWhere: "", kind: "drawer" as const, number: order, nameEn, nameAr: `${nameEn} ع`, photoUrl: null, tracked: false, order, ...extra,
});
const item = (id: string, nameEn: string, nameAr: string, extra: Record<string, unknown> = {}) => ({ id, nameEn, nameAr, unit: "box" as const, per: "", shape: "box" as const, tracked: false, catalogKey: null, photoUrl: null, ...extra });
const variant = (id: string, itemId: string, brand: string, extra: Record<string, unknown> = {}) => ({ id, itemId, brand, product: brand ? "Pro" : "x", spec: "", barcode: null, photoUrl: null, supplier: null, lastPrice: null, isGeneric: !brand, ...extra });
const line = (variantId: string, itemId: string, drawerId: string, qty: number) => ({ id: `${variantId}__${drawerId}`, variantId, itemId, drawerId, qty });

const snap: StockSnapshot = {
  drawers: [drawer("d1", "C1-A1", "Fillings", 1), drawer("d2", "C1-A2", "Gloves", 2), drawer("d3", "SR-A1", "Store shelf", 3)],
  items: [item("i1", "Composite", "كمبوزيت", { catalogKey: "comp", per: "4 g", unit: "syringe" }), item("i2", "Gloves M", "جلافز وسط"), item("i3", "Bond", "بوند")],
  variants: [variant("v1", "i1", ""), variant("v2", "i1", "3M", { warnAt: 3, lastPrice: 450 }), variant("v3", "i2", ""), variant("v4", "i3", "")],
  lines: [line("v1", "i1", "d1", 0), line("v2", "i1", "d1", 2), line("v2", "i1", "d3", 1), line("v3", "i2", "d2", 6), line("v4", "i3", "d1", 1)],
  counts: [{ id: "c1", date: "2026-12-10", byName: "Eman", snapshot: {}, changed: 0 }],
  deliveries: [{ id: "dl1", date: "2026-12-15", supplier: "DentaCarts", invoiceUrl: null, lines: [{ variantId: "v2", drawerId: "d1", qty: 2, price: 450 }], total: 900, ledgerId: "L1", byName: "Hoda" }],
  uses: [],
  suppliers: ["DentaCarts", "Other"],
};
const maps = stock.mapsOf(snap);

// --- who sees the page -------------------------------------------------------------------------
// Assistants keep the cupboard, so they may open the desk app; a dentist still may not.
assert.equal(mayUseDeskApp("Assistant"), true);
assert.equal(mayUseDeskApp("Dentist"), false);
const ids = (pages: Array<{ id: string }>) => pages.map((p) => p.id).join(",");
assert.equal(ids(deskPages("Assistant", ["access.inventory", "access.lab"])), "index,calls,lab,stock,me");
assert.equal(ids(deskPages("Receptionist", ["access.patients"])), "index,chats,patients,calls,recalls,me", "no Stock without its permission");
assert.deepEqual(stock.stockRights("Assistant", ["access.inventory", "inventory.edit"]), { see: true, count: true, manage: false });
assert.deepEqual(stock.stockRights("Owner", undefined), { see: true, count: true, manage: true });
assert.deepEqual(stock.stockRights("Receptionist", []), { see: false, count: false, manage: false });

// --- the cupboard ------------------------------------------------------------------------------
// The 3M brand is low (3 in all drawers, warns at 3); Bond is low at the default level of 1; the
// empty brandless composite row is a placeholder beside a real brand, not something that ran out.
assert.deepEqual([...maps.low.keys()].sort(), ["v2", "v4"]);
const rooms = stock.roomsOf(snap, maps, false);
assert.deepEqual(rooms.map((r) => `${r.code}:${r.name}`), ["C1:Clinic 1", "SR:Store"]);
assert.deepEqual(rooms[0].cabinets[0].drawers.map((d) => `${d.short} ${d.name} ${d.lines}/${d.low}`), ["A1 Fillings 3/2", "A2 Gloves 1/0"]);
assert.equal(stock.roomsOf(snap, maps, true)[1].name, "المخزن");

const rows = stock.drawerLines(snap, maps, "d1", false);
assert.deepEqual(rows.map((r) => `${r.title}|${r.sub}|${r.qty} ${r.unit}|${r.low}`), ["Bond|no brand yet|1 box|low", "Composite|no brand yet · 4 g|0 syringes|", "Composite|3M · Pro · 4 g|2 syringes|low"]);
assert.equal(rows[2].lowNote, "3 in all drawers · warns at 3");
assert.equal(stock.drawerLines(snap, maps, "d1", true)[0].sub, "من غير ماركة");

// Search finds by item, brand or drawer, in either language; "low only" narrows whatever is shown.
assert.deepEqual(stock.foundLines(snap, maps, "3m", false, false).rows.map((r) => r.drawerCode), ["C1-A1", "SR-A1"]);
assert.deepEqual(stock.foundLines(snap, maps, "جلافز", false, true).rows.map((r) => r.title), ["جلافز وسط"]);
assert.deepEqual(stock.foundLines(snap, maps, "", true, false).rows.map((r) => r.id), ["v4__d1", "v2__d1", "v2__d3"]);
assert.equal(stock.foundLines(snap, maps, "", false, false).rows.length, 0, "nothing typed and no filter: the rooms are shown instead");

const sum = stock.summary(snap, maps, "2026-12-22", "en");
assert.equal(sum.low, 2);
assert.equal(sum.countDue, true, "12 days since the last count");
assert.equal(sum.headline, "2 running low · count due");
assert.equal(stock.summary(snap, maps, "2026-12-12", "en").headline, "2 running low");
assert.equal(stock.summary({ ...snap, lines: [line("v3", "i2", "d2", 6)], counts: [{ ...snap.counts[0], date: "2026-12-20" }] }, stock.mapsOf({ ...snap, lines: [line("v3", "i2", "d2", 6)] }), "2026-12-22", "ar").headline, "كل حاجة موجودة");

// --- counting ----------------------------------------------------------------------------------
// A number typed back to what is saved is no longer a change.
let values: Record<string, number> = {};
values = stock.typed(values, "v2__d1", 2, 1);
values = stock.typed(values, "v3__d2", 6, 4);
values = stock.typed(values, "v3__d2", 6, 6);
assert.deepEqual(values, { "v2__d1": 1 });
assert.equal(stock.changedIn(snap.lines.filter((l) => l.drawerId === "d1"), values), 1);
// Used = last + delivered since the last count − today's number, never typed.
assert.deepEqual(stock.walkChanges(snap, values, "2026-12-22"), [{ lineId: "v2__d1", before: 2, after: 1, delivered: 2, used: 3 }]);
assert.deepEqual(stock.stockBody("c-one", "save-count", { date: "2026-12-22", values, scope: "d1" }), { action: "save-count", clinicId: "c-one", date: "2026-12-22", values: { "v2__d1": 1 }, scope: "d1" });

// --- editing one row ---------------------------------------------------------------------------
const form = stock.editFormOf(snap.items[0], snap.variants[1]);
assert.deepEqual(form, { nameAr: "كمبوزيت", nameEn: "Composite", unit: "syringe", per: "4 g", brand: "3M", product: "Pro", spec: "", barcode: "", supplier: "", price: "450", warn: 3 });
assert.deepEqual(stock.editPatches(snap.items[0], snap.variants[1], form), { error: "", item: null, variant: null }, "nothing changed, nothing sent");
// Only the warn-at level moved: one patch, the brand's, carrying the level.
assert.deepEqual(stock.editPatches(snap.items[0], snap.variants[1], { ...form, warn: 5 }), {
  error: "", item: null, variant: { id: "v2", brand: "3M", product: "Pro", spec: "", barcode: "", supplier: "", lastPrice: 450, warnAt: 5 },
});
// One name is enough: the other language borrows it. Arabic digits in the price are read as digits.
const renamed = stock.editPatches(snap.items[0], snap.variants[1], { ...form, nameEn: " ", nameAr: "كمبوزيت فلو", price: "٥٠٠" });
assert.deepEqual(renamed.item, { id: "i1", nameEn: "كمبوزيت فلو", nameAr: "كمبوزيت فلو", unit: "syringe", per: "4 g" });
assert.equal((renamed.variant as { lastPrice: number }).lastPrice, 500);
assert.equal((renamed.variant as Record<string, unknown>).warnAt, undefined, "the level is sent only when it changed");
assert.equal(stock.editPatches(snap.items[0], snap.variants[1], { ...form, nameEn: "", nameAr: "" }).error, "name");
assert.equal(stock.editPatches(snap.items[0], snap.variants[1], { ...form, brand: " " }).error, "brand");
// A brandless row may stay brandless; typing a brand turns it into that brand.
assert.equal(stock.editPatches(snap.items[0], snap.variants[0], stock.editFormOf(snap.items[0], snap.variants[0])).variant, null);
assert.equal((stock.editPatches(snap.items[0], snap.variants[0], { ...stock.editFormOf(snap.items[0], snap.variants[0]), brand: "Ivoclar" }).variant as { brand: string }).brand, "Ivoclar");

// --- adding ------------------------------------------------------------------------------------
assert.ok(stock.catalogHits("بوند").length > 0);
assert.ok(stock.catalogHits("").length <= 24);
// A word that is in an item's own name lists that item before the rest of its group.
assert.match(stock.catalogHits("bond")[0].en, /bond/i);
// Already in the cupboard and in this drawer: nothing to do. In the cupboard but not here: a new row
// of its brandless placeholder. Not in the cupboard: a new item.
assert.deepEqual(stock.addFromCatalog(snap, "d1", "comp"), { kind: "already" });
assert.deepEqual(stock.addFromCatalog(snap, "d2", "comp"), { kind: "line", body: { variantId: "v1", drawerId: "d2" } });
const fresh = stock.addFromCatalog(snap, "d2", "anes-art");
assert.equal(fresh.kind, "item");
if (fresh.kind === "item") assert.deepEqual(fresh.body, { catalogKey: "anes-art", nameEn: "Articaine 4% carpules", nameAr: "بنج أرتيكايين", drawerId: "d2", qty: 0 });
assert.deepEqual(stock.ownItemBody({ nameAr: "شاش", nameEn: "", unit: "pack", per: "", qty: "٣" }, snap.drawers[1]), { nameEn: "شاش", nameAr: "شاش", unit: "pack", per: "", drawerId: "d2", qty: 3, tracked: false });
assert.deepEqual(stock.brandBody({ itemId: "i2", brand: " Top Glove ", product: "", spec: "M", barcode: "", qty: "2" }, "d2"), { itemId: "i2", brand: "Top Glove", product: "", spec: "M", barcode: "", drawerId: "d2", qty: 2 });

// --- a delivery --------------------------------------------------------------------------------
// A known brand goes back to its own drawer; an item with no brand row yet goes to the Store when it
// has a home there.
assert.equal(stock.defaultDrawerFor(snap, maps, "i2", "v3"), "d2");
assert.equal(stock.defaultDrawerFor(snap, maps, "i1"), "d3");
assert.deepEqual(stock.brandChoices(snap, "i1"), { brands: [snap.variants[1]], generic: snap.variants[0] });
const lines: stock.DeliveryLine[] = [
  { key: "a", variantId: "v2", newVariant: null, drawerId: "d1", qty: 2, price: 460 },
  { key: "b", variantId: null, newVariant: { itemId: "i2", brand: "Top Glove", product: "", spec: "M", barcode: null, photoUrl: null }, drawerId: "d2", qty: 5, price: 0 },
];
assert.deepEqual(stock.deliveryCheck(lines, " "), { noPrice: 1, noSupplier: true, total: 920, units: 7 });
assert.deepEqual(stock.deliveryBody("2026-12-22", "DentaCarts", null, lines), {
  date: "2026-12-22", supplier: "DentaCarts", invoiceUrl: null,
  lines: [{ variantId: "v2", newVariant: null, drawerId: "d1", qty: 2, price: 460 }, { variantId: null, newVariant: lines[1].newVariant, drawerId: "d2", qty: 5, price: 0 }],
});
assert.deepEqual(stock.deliveryLineView(maps, lines[0], false), { title: "3M · Pro", sub: "Composite · 4 g", unit: "syringe" });
assert.deepEqual(stock.deliveryLineView(maps, lines[1], true), { title: "Top Glove · M", sub: "جلافز وسط", unit: "علبة" });

// --- a refusal, in the language on screen ------------------------------------------------------
const refused = (error: string) => ({ ok: false as const, kind: "refused" as const, reason: "", status: 409, data: { error } });
assert.equal(stock.stockErrorText(refused("This row still has stock. Confirm the delete to write it off."), "ar"), "السطر ده لسه عليه كمية. أكّد المسح الأول.");
assert.equal(stock.stockErrorText(refused("That drawer no longer exists."), "en"), "That drawer no longer exists.");
assert.ok(stock.stockErrorText({ ok: false, kind: "offline", reason: "", status: 0, data: {} }, "en").length > 0);

console.log("staff app stock: all assertions passed");
