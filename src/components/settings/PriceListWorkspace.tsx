"use client";

/**
 * One price list, every treatment on it, on a single screen.
 *
 * Before this, a list's prices could only be set from inside each treatment's own edit dialog:
 * open a treatment, scroll past its category, icon, duration and lab fee, type one number, save,
 * close, repeat. Pricing sixty treatments on a new insurance list meant sixty dialogs, and there
 * was nowhere at all to SEE a list — no way to answer "what does this insurer actually pay us?"
 * without opening every treatment one at a time.
 *
 * So the list becomes the thing you open, and the treatments become rows in it. Three rules make
 * that safe:
 *
 *   - A blank cell means "charge the standard price", never zero. A clinic fills in only the
 *     treatments it genuinely charges differently, and the rest follow the standard list for free.
 *     Storing a 0 instead would silently make treatments free — see [[ledger-money-field-per-row-type]]
 *     for what placeholder zeros cost the last time they were treated as real money.
 *   - Nothing is written until Save. Every cell is a draft, the count of pending changes is on the
 *     button, and leaving with unsaved work asks first. Live-saving each keystroke would write a
 *     price of "1" on the way to typing "150".
 *   - The blanket discount is shown per row but never folded into the stored number. It is a
 *     prefilled line discount, not a second price, and the day it changes every row has to move
 *     with it. The "patient pays" column is therefore derived, never saved.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { serviceDisplayName } from "@/lib/serviceName";
import { useSettingsText } from "@/lib/useSettingsText";
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Percent,
  Plus,
  Search,
  Settings2,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { onSnapshot, writeBatch, deleteField, doc, addDoc, setDoc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { getGlobalClinicId } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { logActivity } from "@/lib/logger";
import { deleteRecord, RecycleBinError } from "@/lib/recycleBinApi";
import { matchesTokenizedSubstring } from "@/lib/flexibleSearch";
import { PRICE_LISTS_DOC, STANDARD_LIST_ID, toStoredLists, type PriceList } from "@/lib/priceLists";
import { ownedByAnotherList } from "@/lib/serviceMenu";
import PriceListImport from "@/components/settings/PriceListImport";
import PriceChangeDialog from "@/components/settings/PriceChangeDialog";
import ServiceFormDialog, { type ServiceRow } from "@/components/settings/ServiceFormDialog";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { DEFAULT_PRICING_MODE, isPricingMode, type PricingMode } from "@/components/clinical-notes/utils";
import {
  DENTAL_CATEGORIES,
  DentalIcon,
  categoryOf,
  iconForService,
  suggestCategory,
  suggestIcon,
} from "@/lib/dentalIcons";

/** Firestore caps a batch at 500 operations; stay under it with room to spare. */
const BATCH_LIMIT = 400;

function money(value: number): number {
  return Number((Number(value) || 0).toFixed(2));
}

export default function PriceListWorkspace({
  list,
  currency,
  onOpenListSettings,
  onOpenDiscounts,
  onDownload,
  onDirtyChange,
}: {
  list: PriceList;
  currency: string;
  /** Downloads every price list as one Excel file, a sheet per list. */
  onDownload?: () => void;
  /** The gear in the sheet header: this list's own settings window. */
  onOpenListSettings?: () => void;
  /** Clinic tab only: discount reasons and the staff ceiling. */
  onOpenDiscounts?: () => void;
  /** How many typed prices are unsaved, so switching tabs can ask before throwing them away. */
  onDirtyChange?: (count: number) => void;
}) {
  const { language, isRTL } = useLanguage();
  const { showToast, confirm } = useUI();
  const { user } = useAuth();
  const { clinicId } = useClinic();
  const { priceLists, payers } = usePricingPolicy();
  const ar = language === "ar";

  const [services, setServices] = useState<ServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  /** serviceId → what is typed in the cell. "" means "charge the standard price". */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [bulkPercent, setBulkPercent] = useState("");
  /** The "add a treatment to this list" dialog. null = closed. */
  /** The add / edit dialog for a treatment that lives on this list only. `id` set = editing that one. null = closed. */
  const [newOwn, setNewOwn] = useState<{ id?: string; name: string; nameAr: string; price: string; category: string; pricingMode: PricingMode } | null>(null);
  const [ownBusy, setOwnBusy] = useState(false);
  /** The "raise / lower every price" window, opened on this list. */
  const [changeOpen, setChangeOpen] = useState(false);
  /** The panel under the sheet header: Excel import, the fill tools, or "add from your treatments". */
  const [panel, setPanel] = useState<"import" | "tools" | "addFrom" | null>(null);
  const [addMenu, setAddMenu] = useState(false);
  /** The full treatment form (clinic tab): `service: null` adds one. */
  const [serviceForm, setServiceForm] = useState<{ service: ServiceRow | null } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const isStandard = list.id === STANDARD_LIST_ID;
  /**
   * A treatment created ON this list. It has no standard price to fall back to, so its one
   * price lives in the base `price` field — exactly where the Standard list keeps its own —
   * and the cell here reads and writes that field directly.
   */
  const isOwn = (s: ServiceRow) => !!s.listId && s.listId === list.id;
  const hiddenIds = useMemo(() => new Set(list.hiddenServiceIds ?? []), [list.hiddenServiceIds]);
  /** A list that offers only what was put on it (started fresh): no fallback to the standard price. */
  const onlyListed = !isStandard && list.ownMenuOnly === true;
  /** Shared treatments picked from "Add from your treatments" and not saved yet. */
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const [pickId, setPickId] = useState("");

  useEffect(() => {
    const unsub = onSnapshot(getClinicCollection("services"), (snap) => {
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceRow, "id">) }))
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      setServices(rows);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  /** What is stored right now for this list, as text — the baseline every draft is compared to. */
  const stored = useMemo(() => {
    const out: Record<string, string> = {};
    for (const s of services) {
      if (isStandard || isOwn(s)) {
        out[s.id] = Number.isFinite(Number(s.price)) ? String(s.price ?? "") : "";
      } else {
        const v = s.prices?.[list.id];
        out[s.id] = typeof v === "number" ? String(v) : "";
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, list.id, isStandard]);

  const valueFor = (id: string) => (id in drafts ? drafts[id] : (stored[id] ?? ""));

  /** A clinic treatment goes to Recently Deleted, the same as it always has. */
  const deleteService = async (s: ServiceRow) => {
    const ok = await confirm(ar ? `حذف "${serviceDisplayName(s, ar)}" من قائمة الأسعار؟` : `Remove "${s.name}" from the price list?`, {
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteRecord(clinicId || "", "services", s.id);
      setDrafts((d) => {
        const next = { ...d };
        delete next[s.id];
        return next;
      });
      showToast(ar ? "تم نقل العلاج إلى المحذوفات" : "Treatment moved to Recently Deleted", "info");
    } catch (err) {
      showToast(err instanceof RecycleBinError ? err.message : ar ? "تعذر الحذف" : "Could not delete", "error");
    }
  };

  const changed = useMemo(
    () => Object.keys(drafts).filter((id) => (drafts[id] ?? "") !== (stored[id] ?? "")),
    [drafts, stored]
  );

  useEffect(() => {
    onDirtyChange?.(changed.length);
  }, [changed.length, onDirtyChange]);


  const txt = {

    ...useSettingsText("priceListWorkspace"),

    sub: isStandard
      ? ar
        ? "دي الأسعار الأساسية. أي قائمة تانية بتاخد السعر ده لو مالهاش سعر خاص."
        : "These are the standard prices. Every other list falls back to them where it has no price of its own."
      : ar
        ? "سيب الخانة فاضية عشان تتحاسب بالسعر الأساسي. املا بس العلاجات اللي بتتسعّر مختلف."
        : "Leave a cell blank to charge the standard price. Fill in only the treatments this list charges differently.",

    saveCount: (n: number) => (ar ? `حفظ ${n} تغيير` : `Save ${n} change${n === 1 ? "" : "s"}`),

    // Says "shown below" and means it: the search box and the category chips scope this, which is
    // how you price one category at a rate different from the rest. It overwrites cells that
    // already have a number, so the wording must not imply it only touches blank ones.
    bulkBody: ar
      ? "بيحسب سعر كل علاج ظاهر تحت كنسبة خصم من السعر الأساسي، وبيستبدل اللي مكتوب. البحث والفئات بيحددوا اللي هيتغير. مش هيتحفظ غير لما تدوس حفظ."
      : "Prices every treatment shown below at a percentage off its standard price, replacing anything already typed. The search box and category chips narrow what it touches. Nothing is written until you press Save.",

    // Named so it reads as an answer rather than a warning: the treatments are missing on purpose,
    // and the sentence says where to put them back.
    hidden: (n: number) =>
      ar
        ? `${n} علاج مش مغطى من الشركة دي، فمش ظاهر هنا. لو بتغطيهم، فعّلهم من الإعدادات ← التأمين.`
        : `${n} treatment${n === 1 ? " is" : "s are"} not covered by this company, so ${n === 1 ? "it is" : "they are"} not shown. To cover ${n === 1 ? "it" : "them"}, tick ${n === 1 ? "it" : "them"} under Settings → Insurance.`,

    hiddenToast: (name: string) =>
      ar ? `"${name}" اتشال من القائمة دي — تلاقيه تحت في «مخفي» لو حبيت ترجّعه` : `"${name}" taken off this list — it is under "Hidden" at the bottom if you want it back`,
    hiddenSection: (n: number) => (ar ? `مخفي من القائمة دي (${n})` : `Hidden from this list (${n})`),
    hiddenSectionHint: ar
      ? "دي علاجات العيادة الأساسية. القائمة دي مش بتعرضها، وباقي القوايم لسه فيها. عشان تمسح علاج من كل حتة، روح تبويب «العلاجات»."
      : "These are your clinic's main treatments. This list does not offer them; your other lists still do. To delete one everywhere, use the Treatments tab.",
    deleteOwnShort: ar ? "احذف" : "Delete",
    editOwnShort: ar ? "عدّل" : "Edit",
    editOwnTitle: ar ? "تعديل العلاج" : "Edit treatment",
    editOwnBody: ar
      ? "الاسم والسعر والفئة وطريقة الحساب للعلاج ده على القائمة دي. الزيارات اللي اتسجلت قبل كده بتفضل زي ما هي."
      : "The name, price, category and billing of this treatment on this list. Visits already recorded keep what they had.",
    ownSave: ar ? "احفظ" : "Save",
    savedOwn: (name: string) => (ar ? `"${name}" اتعدّل` : `"${name}" updated`),
    removeShort: ar ? "شيله من القائمة" : "Remove",
    shownToast: (name: string) => (ar ? `"${name}" رجع يظهر على القائمة دي` : `"${name}" shown on this list again`),
    deleteOwnBody: (name: string) =>
      ar
        ? `"${name}" موجود على القائمة دي بس. هيتنقل للمحذوفات ومش هيظهر في أي شاشة.`
        : `"${name}" exists on this list only. It moves to Recently Deleted and leaves every menu.`,
    createdOwn: (name: string) => (ar ? `"${name}" اتضاف على القائمة دي بس` : `"${name}" added to this list only`),

    blanketNote: (pct: number) =>
      ar
        ? `كل خدمة من القائمة دي بتيجي وعليها خصم ${pct}% ظاهر وقابل للتعديل، فوق السعر ده.`
        : `Services picked from this list arrive with a visible, editable ${pct}% discount on top of this price.`,

  };

  // Every treatment is priceable on every list (insurer coverage lists were retired 2026-10-05);
  // only another list's own treatments are not this list's business.
  const covered = useMemo(
    () =>
      services.filter((s) => {
        if (ownedByAnotherList(s, list.id)) return false;
        if (!onlyListed || isOwn(s)) return true;
        // On a list started fresh: only what has a price here, or is being added now.
        return typeof s.prices?.[list.id] === "number" || adding.has(s.id);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [services, list.id, onlyListed, adding],
  );
  /** The clinic's shared treatments not on this list yet — what "Add from your treatments" offers. */
  const addable = useMemo(
    () => (onlyListed ? services.filter((s) => !s.listId && typeof s.prices?.[list.id] !== "number" && !adding.has(s.id)) : []),
    [services, list.id, onlyListed, adding],
  );
  const addShared = (id: string) => {
    const s = services.find((x) => x.id === id);
    if (!s) return;
    setAdding((a) => new Set(a).add(id));
    // Starts at the standard price; the cell is the price on this list, typed over before Save.
    setDrafts((d) => ({ ...d, [id]: String(Number(s.price) || 0) }));
    setPickId("");
  };

  /**
   * Take a treatment off this list now: a shared one loses its price here (and so leaves this
   * list's menu); one created on this list goes to Recently Deleted.
   */
  const removeFromList = async (s: ServiceRow) => {
    if (isOwn(s)) return deleteOwn(s);
    if (adding.has(s.id) && typeof s.prices?.[list.id] !== "number") {
      setAdding((a) => {
        const n = new Set(a);
        n.delete(s.id);
        return n;
      });
      setDrafts((d) => {
        const n = { ...d };
        delete n[s.id];
        return n;
      });
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, `clinics/${getGlobalClinicId()}/services`, s.id), { [`prices.${list.id}`]: deleteField() });
      await batch.commit();
      setDrafts((d) => {
        const n = { ...d };
        delete n[s.id];
        return n;
      });
      await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Price Lists Updated", `Removed "${s.name}" from "${list.name}"`);
      showToast(ar ? `"${s.name}" اتشال من القائمة دي` : `"${s.name}" removed from this list`, "info");
    } catch {
      showToast(txt.failed, "error");
    }
  };

  /** Empty the list in one go: every shared price on it cleared; its own treatments to Recently Deleted. */
  const removeAll = async () => {
    const shared = services.filter((s) => !s.listId && typeof s.prices?.[list.id] === "number");
    const own = services.filter((s) => isOwn(s));
    if (shared.length + own.length === 0) return;
    const ok = await confirm(
      ar
        ? `هيتشال ${shared.length + own.length} علاج من "${list.name}". العلاجات اللي اتعملت على القائمة دي بس هتروح للمحذوفات. تكمّل؟`
        : `This takes ${shared.length + own.length} treatments off "${list.name}". Those created on this list only go to Recently Deleted. Continue?`,
      { title: ar ? "فضّي القائمة" : "Empty this list", confirmLabel: ar ? "فضّيها" : "Empty it", tone: "danger" },
    );
    if (!ok) return;
    setSaving(true);
    try {
      const clinic = getGlobalClinicId();
      for (let i = 0; i < shared.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        for (const s of shared.slice(i, i + BATCH_LIMIT)) batch.update(doc(db, `clinics/${clinic}/services`, s.id), { [`prices.${list.id}`]: deleteField() });
        await batch.commit();
      }
      for (const s of own) await deleteRecord(clinicId || "", "services", s.id);
      setDrafts({});
      setAdding(new Set());
      await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Price Lists Updated", `Emptied "${list.name}"`);
      showToast(ar ? "القائمة اتفضّت" : "List emptied", "info");
    } catch (err) {
      showToast(err instanceof RecycleBinError ? err.message : txt.failed, "error");
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(
    () =>
      covered.filter(
        (s) =>
          matchesTokenizedSubstring(s.name, search) &&
          (categoryFilter === "all" || (s.category || suggestCategory(s.name)) === categoryFilter)
      ),
    [covered, search, categoryFilter]
  );

  /**
   * Shared treatments this list hides. They leave the main list for a folded section at the
   * bottom, so hiding one reads as taking it off — the row no longer sits there looking
   * undeletable. Search and the category chips scope it like everything else.
   */
  const hiddenRows = useMemo(
    () => (isStandard ? [] : filtered.filter((s) => hiddenIds.has(s.id) && !isOwn(s))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, hiddenIds, isStandard, list.id]
  );

  const grouped = useMemo(() => {
    const byCat = new Map<string, ServiceRow[]>();
    for (const s of filtered) {
      if (!isStandard && hiddenIds.has(s.id) && !isOwn(s)) continue;
      const key = s.category || suggestCategory(s.name);
      byCat.set(key, [...(byCat.get(key) || []), s]);
    }
    return DENTAL_CATEGORIES.filter((c) => byCat.has(c.key)).map((c) => ({
      category: c,
      items: byCat.get(c.key)!,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, hiddenIds, isStandard, list.id]);

  const usedCategories = useMemo(() => {
    const used = new Set(covered.map((s) => s.category || suggestCategory(s.name)));
    return DENTAL_CATEGORIES.filter((c) => used.has(c.key));
  }, [covered]);

  /** Fill blanks from the standard price, so a new list is priced in one gesture, not sixty. */
  const applyBulk = () => {
    const pct = Math.min(100, Math.max(0, Number(bulkPercent)));
    if (!Number.isFinite(pct)) return;
    const next = { ...drafts };
    for (const s of filtered) {
      // A hidden row is not on this list's menu, and an own row HAS no standard price to
      // discount from — the fill would write nonsense onto both.
      if (hiddenIds.has(s.id) || isOwn(s)) continue;
      const base = Number(s.price) || 0;
      next[s.id] = String(money(base * (1 - pct / 100)));
    }
    setDrafts(next);
  };

  const clearAll = () => {
    const next = { ...drafts };
    for (const s of filtered) if (!hiddenIds.has(s.id) && !isOwn(s)) next[s.id] = "";
    setDrafts(next);
  };

  /**
   * Hide or show a shared treatment on this list. Written at once, not on Save: it is one
   * decision about one row, and leaving it as a draft next to sixty price cells would make
   * "3 changes" mean two different kinds of thing.
   */
  const toggleHidden = async (s: ServiceRow) => {
    const hide = !hiddenIds.has(s.id);
    const nextIds = hide ? [...hiddenIds, s.id] : [...hiddenIds].filter((id) => id !== s.id);
    const nextLists = priceLists.map((l) => (l.id === list.id ? { ...l, hiddenServiceIds: nextIds } : l));
    try {
      await setDoc(getClinicDoc("settings", PRICE_LISTS_DOC), { lists: toStoredLists(nextLists) }, { merge: true });
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Price Lists Updated",
        `${hide ? "Hid" : "Showed"} "${s.name}" on "${list.name}"`
      );
      showToast(hide ? txt.hiddenToast(s.name) : txt.shownToast(s.name), "success");
    } catch {
      showToast(txt.failed, "error");
    }
  };

  /** A treatment created on this list is deleted the way any treatment is: into the recycle bin. */
  const deleteOwn = async (s: ServiceRow) => {
    const ok = await confirm(txt.deleteOwnBody(s.name), { title: txt.deleteOwnTitle, confirmLabel: txt.deleteOwnConfirm, tone: "danger" });
    if (!ok) return;
    try {
      await deleteRecord(clinicId || "", "services", s.id);
      setDrafts((d) => {
        const next = { ...d };
        delete next[s.id];
        return next;
      });
      showToast(txt.deletedOwn, "info");
    } catch (err) {
      showToast(err instanceof RecycleBinError ? err.message : txt.failed, "error");
    }
  };

  const openNewOwn = () => setNewOwn({ nameAr: "", name: "", price: "", category: "", pricingMode: DEFAULT_PRICING_MODE });
  const openEditOwn = (s: ServiceRow) =>
    setNewOwn({
      id: s.id,
      name: s.name || "",
      nameAr: String((s as { nameAr?: unknown }).nameAr || ""),
      price: Number.isFinite(Number(s.price)) ? String(s.price ?? "") : "",
      category: s.category || suggestCategory(s.name || ""),
      pricingMode: s.pricingMode || DEFAULT_PRICING_MODE,
    });

  /**
   * Save the dialog onto the treatment it was opened on. Only a list-only treatment is edited
   * here; the clinic's main treatments are edited on the Treatments tab, which every list shares.
   */
  const saveOwn = async () => {
    if (!newOwn?.id) return;
    const name = newOwn.name.trim();
    const price = Number(newOwn.price);
    if (!name || !Number.isFinite(price) || price < 0) return;
    const category = newOwn.category || suggestCategory(name);
    const id = newOwn.id;
    setOwnBusy(true);
    try {
      await updateDoc(getClinicDoc("services", id), {
        name,
        nameAr: newOwn.nameAr.trim(),
        price: money(price),
        category,
        icon: suggestIcon(name) || categoryOf(category).icon,
        pricingMode: newOwn.pricingMode,
      });
      // The row's own price cell may hold an unsaved number; the dialog's price wins.
      setDrafts((d) => {
        const n = { ...d };
        delete n[id];
        return n;
      });
      await logActivity({ uid: user?.uid, name: user?.name, role: user?.role }, "Price Lists Updated", `Edited "${name}" on "${list.name}"`);
      showToast(txt.savedOwn(name), "success");
      setNewOwn(null);
    } catch {
      showToast(txt.failed, "error");
    } finally {
      setOwnBusy(false);
    }
  };

  /**
   * Create a treatment that exists on this list alone.
   *
   * The same record shape the Treatments page writes, so every picker, the reports and the
   * phone read it like any other — plus `listId`, which is the whole difference. Category and
   * icon are suggested from the name exactly as the Treatments page does, and stay editable
   * there afterwards.
   */
  const createOwn = async () => {
    if (!newOwn) return;
    const name = newOwn.name.trim();
    const price = Number(newOwn.price);
    if (!name || !Number.isFinite(price) || price < 0) return;
    const category = newOwn.category || suggestCategory(name);
    setOwnBusy(true);
    try {
      await addDoc(getClinicCollection("services"), {
        name,
        nameAr: newOwn.nameAr.trim(),
        price: money(price),
        category,
        icon: suggestIcon(name) || categoryOf(category).icon,
        requiresLab: false,
        estimatedLabFee: 0,
        durationMinutes: null,
        pricingMode: newOwn.pricingMode,
        prices: {},
        listId: list.id,
        createdAt: new Date().toISOString(),
      });
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Price Lists Updated",
        `Added "${name}" to "${list.name}" only`
      );
      showToast(txt.createdOwn(name), "success");
      setNewOwn(null);
    } catch {
      showToast(txt.failed, "error");
    } finally {
      setOwnBusy(false);
    }
  };

  const save = async () => {
    if (changed.length === 0) return;
    setSaving(true);
    try {
      const clinicId = getGlobalClinicId();
      for (let i = 0; i < changed.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        for (const id of changed.slice(i, i + BATCH_LIMIT)) {
          const ref = doc(db, `clinics/${clinicId}/services`, id);
          const raw = (drafts[id] ?? "").trim();
          const own = services.some((s) => s.id === id && isOwn(s));
          if (isStandard || own) {
            // The standard list IS the `price` field — that is why adding lists needed no migration.
            batch.update(ref, { price: raw === "" ? 0 : money(Math.max(0, Number(raw))) });
          } else if (raw === "") {
            // Removed, not zeroed. An absent entry falls back to the standard price; a stored 0
            // would mean the treatment is genuinely free on this list.
            batch.update(ref, { [`prices.${list.id}`]: deleteField() });
          } else {
            batch.update(ref, { [`prices.${list.id}`]: money(Math.max(0, Number(raw))) });
          }
        }
        await batch.commit();
      }
      await logActivity(
        { uid: user?.uid, name: user?.name, role: user?.role },
        "Price Lists Updated",
        `Repriced ${changed.length} treatment${changed.length === 1 ? "" : "s"} on "${list.name}"`
      );
      setDrafts({});
      setAdding(new Set());
      showToast(txt.saved, "success");
    } catch {
      showToast(txt.failed, "error");
    } finally {
      setSaving(false);
    }
  };

  /** The company this list belongs to, if one points at it — named in the sheet header. */
  const company = !isStandard ? payers.find((p) => p.priceListId === list.id && p.active) ?? null : null;
  /** Treatments nobody gave a billing rule. Charged per tooth by default — the one silent risk on this screen. */
  const unsetRules = isStandard ? covered.filter((s) => !isPricingMode(s.pricingMode)).length : 0;
  const blanket = list.generalDiscountPercent;

  const facts = [
    isStandard
      ? ar
        ? "أسعار العيادة الأساسية. أي قائمة مالهاش سعر خاص لعلاج بتاخد السعر ده."
        : "The clinic's own prices. Any list with no price of its own for a treatment charges this one."
      : company
        ? ar
          ? "قائمة شركة"
          : "Company list"
        : ar
          ? "قائمة أسعار"
          : "Price list",
    list.isDefault ? (ar ? "الافتراضية" : "Default") : null,
    !list.active ? (ar ? "موقوفة" : "Stopped") : null,
    !isStandard ? (onlyListed ? (ar ? "فيها بس اللي ضفته" : "Holds only what you add") : ar ? "الخانة الفاضية = سعر العيادة" : "Empty cell = clinic price") : null,
  ].filter(Boolean) as string[];

  /** Excel keys: Enter / ↓ to the next row's price, Shift+Enter / ↑ back up. */
  const moveCell = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    const step = e.key === "Enter" ? (e.shiftKey ? -1 : 1) : e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = sheetRef.current?.querySelector<HTMLInputElement>(`input[data-cell="${index + step}"]`);
    if (next) {
      next.focus();
      next.select();
    }
  };

  const togglePanel = (p: "import" | "tools" | "addFrom") => setPanel((cur) => (cur === p ? null : p));

  const btn = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-line bg-surface px-3 py-2.5 text-xs font-bold text-ink-body transition hover:bg-surface-subtle disabled:opacity-50 sm:py-2";
  const btnOn = "inline-flex items-center justify-center gap-1.5 rounded-xl border border-ink-slab bg-ink-slab px-3 py-2.5 text-xs font-bold text-white transition disabled:opacity-50 sm:py-2";
  const cell = "border-e border-line px-3 py-2 last:border-e-0";
  let rowNo = 0;

  return (
    <div className="w-full space-y-4 pb-4" dir={ar ? "rtl" : "ltr"}>
      <div ref={sheetRef} className="overflow-clip rounded-b-2xl border border-t-0 border-line bg-surface">
        {/* --- the sheet header: which list this is, and everything you can do to it --- */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5">
          <div className="min-w-0">
            <h3 className="text-base font-black tracking-tight text-ink sm:text-lg">
              {isStandard ? (ar ? "أسعار العيادة" : "Clinic prices") : ar && list.nameAr ? list.nameAr : list.name}
            </h3>
            <p className="mt-0.5 text-[11px] font-semibold text-ink-muted">{facts.join(" · ")}</p>
            {blanket > 0 && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-warn-tint px-2 py-0.5 text-[11px] font-bold text-warn">
                <Percent size={11} /> {txt.blanketNote(blanket)}
              </p>
            )}
            {unsetRules > 0 && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-warn-tint px-2 py-0.5 text-[11px] font-bold text-warn">
                <AlertTriangle size={11} />
                {ar ? `${unsetRules} علاج طريقة حسابه مش محددة — دوس عليها في الجدول` : `${unsetRules} treatment${unsetRules === 1 ? " has" : "s have"} no billing rule — press it in the sheet`}
              </p>
            )}
          </div>

          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            {isStandard ? (
              <button
                type="button"
                data-tour="price-add-service"
                onClick={() => setServiceForm({ service: null })}
                disabled={saving}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 py-2.5 text-xs font-bold text-ink-on-accent shadow-sm transition hover:bg-accent-strong disabled:opacity-50 sm:py-2"
              >
                <Plus size={14} /> {ar ? "إضافة علاج" : "Add treatment"}
              </button>
            ) : (
              <span className="relative col-span-2">
                <button
                  type="button"
                  onClick={() => (onlyListed ? setAddMenu((v) => !v) : openNewOwn())}
                  disabled={saving}
                  aria-expanded={onlyListed ? addMenu : undefined}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 py-2.5 text-xs font-bold text-ink-on-accent shadow-sm transition hover:bg-accent-strong disabled:opacity-50 sm:w-auto sm:py-2"
                >
                  <Plus size={14} /> {ar ? "إضافة علاج" : "Add treatment"}
                  {onlyListed && <ChevronDown size={13} />}
                </button>
                {addMenu && (
                  <>
                    <button type="button" aria-label={ar ? "إغلاق" : "Close"} className="fixed inset-0 z-30 cursor-default" onClick={() => setAddMenu(false)} />
                    <div className="absolute start-0 top-full z-40 mt-1.5 w-64 overflow-hidden rounded-xl border border-line bg-surface shadow-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenu(false);
                          setPanel("addFrom");
                        }}
                        className="block w-full px-3.5 py-2.5 text-start text-xs font-bold text-ink hover:bg-surface-subtle"
                      >
                        {ar ? "علاج من علاجات العيادة" : "One of the clinic's treatments"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenu(false);
                          openNewOwn();
                        }}
                        className="block w-full border-t border-line px-3.5 py-2.5 text-start text-xs font-bold text-ink hover:bg-surface-subtle"
                      >
                        {ar ? "علاج جديد على القائمة دي بس" : "A new treatment for this list only"}
                      </button>
                    </div>
                  </>
                )}
              </span>
            )}
            {/* Off while typed prices are unsaved: the window writes straight to the list, and the
                typed cells would then be compared against prices that moved under them. */}
            <button
              type="button"
              onClick={() => setChangeOpen(true)}
              disabled={saving || changed.length > 0 || services.length === 0}
              title={changed.length > 0 ? (ar ? "احفظ أو الغي التعديلات الأول" : "Save or discard your changes first") : undefined}
              className={btn}
            >
              <ArrowUpDown size={14} />
              <span className="sm:hidden">{ar ? "زوّد / قلّل" : "Raise / lower"}</span>
              <span className="hidden sm:inline">{ar ? "زوّد / قلّل الأسعار" : "Raise / lower prices"}</span>
            </button>
            {!isStandard && (
              <button type="button" onClick={() => togglePanel("import")} aria-pressed={panel === "import"} className={panel === "import" ? btnOn : btn}>
                <FileSpreadsheet size={14} /> {ar ? "استيراد Excel" : "Import Excel"}
              </button>
            )}
            {!isStandard && (
              <button type="button" onClick={() => togglePanel("tools")} aria-pressed={panel === "tools"} className={panel === "tools" ? btnOn : btn}>
                <Wand2 size={14} /> {ar ? "أدوات" : "Tools"}
              </button>
            )}
            {isStandard && onOpenDiscounts && (
              <button type="button" onClick={onOpenDiscounts} className={btn}>
                <Percent size={14} /> {ar ? "قواعد الخصم" : "Discount rules"}
              </button>
            )}
            {/* Off while typed prices are unsaved: the file must match what is saved, not what is half typed. */}
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                disabled={changed.length > 0 || services.length === 0}
                title={changed.length > 0 ? (ar ? "احفظ أو الغي التعديلات الأول" : "Save or discard your changes first") : undefined}
                className={btn}
                data-tour="price-download"
              >
                <Download size={14} /> {ar ? "تحميل Excel" : "Download Excel"}
              </button>
            )}
            {onOpenListSettings && (
              <button type="button" onClick={onOpenListSettings} className={btn}>
                <Settings2 size={14} /> {ar ? "إعدادات القائمة" : "List settings"}
              </button>
            )}
          </div>
        </div>

        {/* --- panels the header opens, one at a time --- */}
        {panel === "import" && !isStandard && (
          <div className="border-b border-line bg-surface-subtle p-4">
            <PriceListImport list={list} services={services} ar={ar} />
          </div>
        )}

        {panel === "addFrom" && onlyListed && (
          <div className="flex flex-wrap items-end gap-3 border-b border-line bg-surface-subtle p-4">
            <div className="min-w-0 flex-1">
              <h4 className="text-sm font-black text-ink">{ar ? "ضيف من علاجاتك" : "Add from your treatments"}</h4>
              <p className="mt-1 text-xs font-medium text-ink-muted">
                {ar
                  ? "القائمة دي فيها بس اللي ضفته أو استوردته. اختار علاج من قائمتك الأساسية وحط سعره هنا."
                  : "This list holds only what you add or import. Pick one of your treatments and give it a price here."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <select
                  value={pickId}
                  onChange={(e) => setPickId(e.target.value)}
                  disabled={saving || addable.length === 0}
                  className="min-w-[14rem] flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink outline-none focus:border-accent disabled:opacity-60"
                >
                  <option value="">{addable.length === 0 ? (ar ? "كل علاجاتك على القائمة" : "Every treatment is on this list") : ar ? "اختار علاج…" : "Pick a treatment…"}</option>
                  {addable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {serviceDisplayName(s, ar)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => addShared(pickId)}
                  disabled={saving || !pickId}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink-slab px-4 py-2 text-sm font-bold text-white transition hover:bg-ink disabled:opacity-40"
                >
                  <Plus size={14} /> {ar ? "ضيف" : "Add"}
                </button>
              </div>
            </div>
          </div>
        )}

        {panel === "tools" && !isStandard && (
          <div className="space-y-4 border-b border-line bg-surface-subtle p-4">
            <div>
              <h4 className="flex items-center gap-2 text-sm font-black text-ink">
                <Wand2 size={15} className="text-accent" /> {txt.bulkTitle}
              </h4>
              <p className="mt-1 max-w-prose text-xs font-medium text-ink-muted">{txt.bulkBody}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="relative">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={bulkPercent}
                    onChange={(e) => setBulkPercent(e.target.value)}
                    placeholder="10"
                    disabled={saving}
                    className="w-24 rounded-xl border border-line bg-surface py-2 pl-3 pr-7 text-sm font-bold tabular-nums text-ink-body outline-none focus:border-accent disabled:opacity-50"
                  />
                  <Percent size={12} className={`absolute top-1/2 -translate-y-1/2 text-ink-muted ${isRTL ? "left-2.5" : "right-2.5"}`} />
                </span>
                <button
                  type="button"
                  onClick={applyBulk}
                  disabled={saving || bulkPercent === ""}
                  className="rounded-xl bg-accent px-4 py-2 text-sm font-bold text-ink-on-accent transition hover:bg-accent-strong disabled:opacity-40"
                >
                  {txt.bulkApply}
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  disabled={saving}
                  className="rounded-xl border border-line bg-surface px-4 py-2 text-sm font-bold text-ink-body transition hover:bg-surface-muted disabled:opacity-50"
                >
                  {txt.bulkClear}
                </button>
              </div>
            </div>
            {onlyListed && (
              <div className="border-t border-line pt-4">
                <button
                  type="button"
                  onClick={removeAll}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-danger/30 bg-surface px-4 py-2 text-sm font-bold text-danger transition hover:bg-danger-tint disabled:opacity-40"
                >
                  <Trash2 size={14} /> {ar ? "فضّي القائمة" : "Empty this list"}
                </button>
              </div>
            )}
          </div>
        )}

        {/* --- search and categories --- */}
        <div className="space-y-2.5 border-b border-line px-4 py-3">
          <div className="relative">
            <Search size={16} className={`absolute top-1/2 -translate-y-1/2 text-ink-muted ${isRTL ? "right-3.5" : "left-3.5"}`} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={txt.search}
              className={`w-full rounded-xl border border-line bg-surface-subtle py-2.5 text-sm font-semibold text-ink outline-none transition-all focus:border-accent focus:bg-surface ${isRTL ? "pr-10 pl-4" : "pl-10 pr-4"}`}
            />
          </div>
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
            <button
              type="button"
              onClick={() => setCategoryFilter("all")}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                categoryFilter === "all" ? "bg-ink-slab text-white" : "border border-line bg-surface text-ink-body hover:bg-surface-subtle"
              }`}
            >
              {txt.all} · {covered.length}
            </button>
            {usedCategories.map((c) => (
              <button
                type="button"
                key={c.key}
                onClick={() => setCategoryFilter(categoryFilter === c.key ? "all" : c.key)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                  categoryFilter === c.key ? "bg-ink-slab text-white" : "border border-line bg-surface text-ink-body hover:bg-surface-subtle"
                }`}
              >
                <DentalIcon id={c.icon} size={14} mono={categoryFilter === c.key} />
                {ar ? c.ar : c.en}
              </button>
            ))}
          </div>
        </div>

        {/* --- the sheet --- */}
        {loading ? (
          <div className="flex justify-center py-16 text-ink-muted">
            <Loader2 size={22} className="animate-spin" />
          </div>
        ) : grouped.length === 0 && hiddenRows.length === 0 ? (
          <div className="px-4 py-16 text-center text-sm font-bold text-ink-muted">{txt.none}</div>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-[11px] font-black text-ink-muted">
                <th className={`${cell} sticky top-0 z-10 hidden w-11 bg-surface-subtle text-center sm:table-cell`}>#</th>
                <th className={`${cell} sticky top-0 z-10 bg-surface-subtle text-start`}>{txt.treatment}</th>
                <th className={`${cell} sticky top-0 z-10 hidden w-28 bg-surface-subtle text-start sm:table-cell`}>{ar ? "الحساب" : "Billing"}</th>
                <th className={`${cell} sticky top-0 z-10 w-32 bg-surface-subtle text-end text-ink`}>
                  {isStandard ? (ar ? "السعر" : "Price") : ar ? `سعر ${list.nameAr || list.name}` : `${list.name} price`}
                </th>
                {blanket > 0 && (
                  <th className={`${cell} sticky top-0 z-10 hidden w-28 bg-surface-subtle text-end sm:table-cell`}>{txt.patientPays}</th>
                )}
                <th className={`${cell} sticky top-0 z-10 bg-surface-subtle`}>
                  <span className="sr-only">{ar ? "تعديل" : "Actions"}</span>
                </th>
              </tr>
            </thead>
            {grouped.map(({ category, items }) => (
              <tbody key={category.key}>
                <tr className="border-t border-line bg-surface-subtle/60">
                  <td colSpan={blanket > 0 ? 6 : 5} className="px-3 py-1.5">
                    <span className="flex items-center gap-2 text-[11px] font-black text-ink-body">
                      <DentalIcon id={category.icon} size={14} />
                      {ar ? category.ar : category.en}
                      <span className="font-bold text-ink-muted">{items.length}</span>
                    </span>
                  </td>
                </tr>
                {items.map((s) => {
                  const index = rowNo++;
                  const base = Number(s.price) || 0;
                  const raw = valueFor(s.id).trim();
                  const effective = raw === "" ? base : Math.max(0, Number(raw) || 0);
                  const isDirty = (drafts[s.id] ?? stored[s.id] ?? "") !== (stored[s.id] ?? "");
                  const own = isOwn(s);
                  const mode = isPricingMode(s.pricingMode) ? s.pricingMode : null;
                  return (
                    <tr key={s.id} className="border-t border-line hover:bg-surface-subtle/50">
                      <td className={`${cell} hidden text-center font-figure text-[11px] font-bold text-ink-muted sm:table-cell`}>{index + 1}</td>
                      <td className={cell}>
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-bold text-ink max-sm:line-clamp-2">{serviceDisplayName(s, ar)}</span>
                          {own && (
                            <span className="shrink-0 rounded-md bg-ink-slab px-1.5 py-0.5 text-[10px] font-black text-white">{txt.onlyHere}</span>
                          )}
                        </span>
                      </td>
                      <td className={`${cell} hidden sm:table-cell`}>
                        {mode ? (
                          <span className="text-xs font-semibold text-ink-body">{txt[`mode_${mode}` as "mode_per_tooth" | "mode_flat" | "mode_per_arch"]}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => (own ? openEditOwn(s) : setServiceForm({ service: s }))}
                            className="inline-flex items-center gap-1 rounded-md border border-warn/25 bg-warn-tint px-1.5 py-0.5 text-[11px] font-bold text-warn"
                          >
                            <AlertTriangle size={10} /> {ar ? "مش محددة" : "Not set"}
                          </button>
                        )}
                      </td>
                      <td className={`border-e border-line p-0 ${isDirty ? "bg-accent-tint" : ""}`}>
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          data-cell={index}
                          aria-label={`${serviceDisplayName(s, ar)} — ${isStandard ? (ar ? "السعر" : "price") : list.name}`}
                          value={valueFor(s.id)}
                          disabled={saving}
                          onChange={(e) => setDrafts({ ...drafts, [s.id]: e.target.value })}
                          onKeyDown={(e) => moveCell(e, index)}
                          onFocus={(e) => e.currentTarget.select()}
                          placeholder={isStandard || own ? "0" : onlyListed ? (ar ? "السعر هنا" : "Price here") : ar ? "زي العيادة" : "Clinic price"}
                          className="w-full bg-transparent px-3 py-2.5 text-end font-figure text-sm font-bold text-ink outline-none placeholder:font-semibold placeholder:text-ink-muted/70 focus:bg-surface focus:ring-2 focus:ring-inset focus:ring-accent disabled:opacity-60 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                      </td>
                      {blanket > 0 && (
                        <td className={`${cell} hidden text-end font-figure text-sm font-semibold text-ink-body sm:table-cell`}>
                          {money(effective * (1 - blanket / 100)).toLocaleString()}
                        </td>
                      )}
                      <td className={`${cell} whitespace-nowrap`}>
                        <span className="flex justify-end gap-1">
                          {isStandard ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setServiceForm({ service: s })}
                                aria-label={`${ar ? "تعديل" : "Edit"} ${serviceDisplayName(s, ar)}`}
                                title={ar ? "تعديل التفاصيل" : "Edit details"}
                                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-muted hover:text-ink max-lg:p-2.5"
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteService(s)}
                                aria-label={`${ar ? "حذف" : "Delete"} ${serviceDisplayName(s, ar)}`}
                                title={ar ? "حذف" : "Delete"}
                                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-danger-tint hover:text-danger max-lg:p-2.5"
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          ) : (
                            <>
                              {own && (
                                <button
                                  type="button"
                                  onClick={() => openEditOwn(s)}
                                  disabled={saving}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold text-ink-body transition hover:bg-surface-muted disabled:opacity-50"
                                >
                                  <Pencil size={13} /> {txt.editOwnShort}
                                </button>
                              )}
                              {own || onlyListed ? (
                                <button
                                  type="button"
                                  onClick={() => (own ? deleteOwn(s) : removeFromList(s))}
                                  disabled={saving}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold text-ink-muted transition hover:bg-danger-tint hover:text-danger disabled:opacity-50"
                                >
                                  <Trash2 size={13} /> {own ? txt.deleteOwnShort : txt.removeShort}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => toggleHidden(s)}
                                  disabled={saving}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold text-ink-muted transition hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                                >
                                  <EyeOff size={13} /> {txt.hide}
                                </button>
                              )}
                            </>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        )}
      </div>

      {/* Hidden from this list: folded away, one click to bring a treatment back. */}
      {hiddenRows.length > 0 && (
        <details className="group rounded-2xl border border-dashed border-line bg-surface">
          <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 text-sm font-black text-ink-muted hover:text-ink [&::-webkit-details-marker]:hidden">
            <EyeOff size={16} />
            <span>{txt.hiddenSection(hiddenRows.length)}</span>
            <ChevronDown size={16} className="ms-auto transition-transform group-open:rotate-180" />
          </summary>
          <div className="border-t border-line px-4 pb-4 pt-3">
            <p className="mb-3 text-xs font-semibold leading-relaxed text-ink-muted">{txt.hiddenSectionHint}</p>
            <ul className="space-y-1.5">
              {hiddenRows.map((s) => (
                <li key={s.id} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-subtle px-3 py-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted">
                    <DentalIcon id={iconForService(s)} size={18} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink-body">{serviceDisplayName(s, ar)}</span>
                  <button
                    type="button"
                    onClick={() => toggleHidden(s)}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-bold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                  >
                    <Eye size={14} /> {txt.show}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}

      {changeOpen && (
        <PriceChangeDialog
          services={services}
          lists={priceLists}
          initialListId={list.id}
          currency={currency}
          onClose={() => setChangeOpen(false)}
        />
      )}

      {serviceForm && (
        <ServiceFormDialog
          service={serviceForm.service}
          priceLists={priceLists}
          currency={currency}
          onClose={() => setServiceForm(null)}
        />
      )}

      {/* --- add a treatment that exists on this list alone --- */}
      {newOwn && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
          <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-[2rem] border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-6 pb-4 pt-5">
              <h3 className="text-lg font-black tracking-tight text-ink">{newOwn.id ? txt.editOwnTitle : txt.addOwnTitle}</h3>
              <button
                type="button"
                onClick={() => setNewOwn(null)}
                className="rounded-full bg-surface-subtle p-2 text-ink-muted transition-colors hover:bg-danger-tint hover:text-danger"
              >
                <X size={17} />
              </button>
            </div>

            <div className="custom-scrollbar space-y-5 overflow-y-auto px-6 py-5">
              <p className="text-xs font-medium text-ink-muted">{newOwn.id ? txt.editOwnBody : txt.addOwnBody}</p>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{txt.ownName}</label>
                <input
                  autoFocus
                  value={newOwn.name}
                  onChange={(e) => setNewOwn({ ...newOwn, name: e.target.value })}
                  placeholder={txt.ownNamePlaceholder}
                  disabled={ownBusy}
                  className="w-full rounded-xl border border-line bg-surface-subtle px-4 py-3 text-sm font-bold text-ink outline-none transition focus:border-accent focus:bg-surface disabled:opacity-60"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{ar ? "الاسم بالعربي" : "Arabic name"}</label>
                <input
                  value={newOwn.nameAr}
                  onChange={(e) => setNewOwn({ ...newOwn, nameAr: e.target.value })}
                  placeholder="اختياري — مثال: تاج زيركون"
                  dir="rtl"
                  disabled={ownBusy}
                  className="w-full rounded-xl border border-line bg-surface-subtle px-4 py-3 text-sm font-bold text-ink outline-none transition focus:border-accent focus:bg-surface disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{txt.ownPrice}</label>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    value={newOwn.price}
                    onChange={(e) => setNewOwn({ ...newOwn, price: e.target.value })}
                    placeholder="0"
                    disabled={ownBusy}
                    className={`w-full rounded-xl border border-line bg-surface-subtle py-3 font-figure text-sm font-bold text-ink outline-none transition focus:border-accent focus:bg-surface disabled:opacity-60 ${isRTL ? "pl-14 pr-4" : "pl-4 pr-14"}`}
                  />
                  <span className={`absolute top-1/2 -translate-y-1/2 text-[10px] font-bold uppercase text-ink-muted ${isRTL ? "left-4" : "right-4"}`}>{currency}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{txt.ownCategory}</label>
                <select
                  value={newOwn.category || suggestCategory(newOwn.name)}
                  onChange={(e) => setNewOwn({ ...newOwn, category: e.target.value })}
                  disabled={ownBusy}
                  className="w-full rounded-xl border border-line bg-surface-subtle px-4 py-3 text-sm font-bold text-ink outline-none transition focus:border-accent focus:bg-surface disabled:opacity-60"
                >
                  {DENTAL_CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {ar ? c.ar : c.en}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{txt.ownBilling}</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["per_tooth", "flat", "per_arch"] as PricingMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setNewOwn({ ...newOwn, pricingMode: mode })}
                      disabled={ownBusy}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition-all ${
                        newOwn.pricingMode === mode
                          ? "border-accent bg-accent-tint text-accent shadow-sm"
                          : "border-line bg-surface-subtle text-ink-muted hover:border-line-strong"
                      }`}
                    >
                      {txt[`mode_${mode}` as "mode_per_tooth" | "mode_flat" | "mode_per_arch"]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-3 border-t border-line px-6 py-4">
              <button
                type="button"
                onClick={() => setNewOwn(null)}
                disabled={ownBusy}
                className="flex-1 rounded-xl border border-line px-4 py-3 text-sm font-bold text-ink-body transition hover:bg-surface-subtle disabled:opacity-50"
              >
                {txt.cancel}
              </button>
              <button
                type="button"
                onClick={newOwn.id ? saveOwn : createOwn}
                disabled={ownBusy || !newOwn.name.trim() || newOwn.price.trim() === "" || !(Number(newOwn.price) >= 0)}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-bold text-ink-on-accent shadow-md transition hover:bg-accent-strong disabled:opacity-40"
              >
                {ownBusy ? <Loader2 size={15} className="animate-spin" /> : newOwn.id ? <Check size={15} /> : <Plus size={15} />} {newOwn.id ? txt.ownSave : txt.ownCreate}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky save bar — the list is long, and the Save button must never be a scroll away. */}
      {changed.length > 0 && (
        <div className="sticky bottom-4 z-20 flex items-center max-lg:bottom-24 justify-between gap-3 rounded-2xl border border-white/10 bg-ink-slab px-4 py-3 shadow-2xl">
          <span className="text-xs font-bold text-white/70">{txt.saveCount(changed.length)}</span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDrafts({})}
              disabled={saving}
              className="rounded-lg px-3 py-2 text-xs font-bold text-white/50 transition hover:text-white disabled:opacity-50"
            >
              <X size={14} />
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-surface px-5 py-2 text-sm font-bold text-ink transition hover:bg-surface-muted disabled:opacity-50"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} {txt.save}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
