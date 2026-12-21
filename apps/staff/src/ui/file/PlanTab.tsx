/**
 * Plan — design/prototype/Profile.dc.html: the work the patient agreed to, then the plan options
 * to compare. The lists come from `~/logic/plan`, which reads the website's own plans.
 */
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import type { JobTap, OptionCard, OptionPill, PlanTabView } from "~/logic/plan";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Spark } from "../Motion";
import { ProgressRing } from "./FileMotion";
import { Tooth } from "../Tooth";
import { Txt } from "../Txt";
import { ToothBadge, cardShadow } from "./Bits";

export const PILL: Record<OptionPill, { bg: string; ink: string; badge: string; badgeInk: string }> = {
  draft: { bg: "#F1F5F9", ink: "#334155", badge: "#111318", badgeInk: "#FFFFFF" },
  chosen: { bg: "#DCFCE7", ink: "#166534", badge: "#16A34A", badgeInk: "#FFFFFF" },
  finished: { bg: "#DCFCE7", ink: "#166534", badge: "#16A34A", badgeInk: "#FFFFFF" },
  declined: { bg: "#F1F5F9", ink: "#94A3B8", badge: "#E2E8F0", badgeInk: "#64748B" },
};

const dashed = { borderWidth: 1.5, borderStyle: "dashed", borderColor: "#CBD5E1", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" } as const;

export function PlanTab({
  view,
  next,
  canWrite,
  onJob,
  onAdd,
  onOption,
  onNewOption,
  onShow,
  onSuggest,
  aiBusy,
}: {
  view: PlanTabView;
  /** The patient's next booking, when there is one. */
  next: { label: string; what: string } | null;
  canWrite: boolean;
  onJob: (tap: JobTap) => void;
  onAdd: () => void;
  onOption: (card: OptionCard) => void;
  onNewOption: () => void;
  onShow: () => void;
  /** "✦ Suggest with AI": the website's plan assistant, on the clinic's AI credits. */
  onSuggest: () => void;
  aiBusy: boolean;
}) {
  const { lang } = useSession();
  const ar = lang === "ar";
  return (
    <View style={{ gap: 12 }}>
      {next ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#FEF3C7" }}>
          <Icon name="calendar" size={20} color="#7A5C00" width={2.2} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size={13} weight="600" color="#7A5C00">
              {(ar ? "الزيارة القادمة · " : "Next visit · ") + next.label}
            </Txt>
            {next.what ? (
              <Txt lh={1.35} color="#1A1206">
                {next.what}
              </Txt>
            ) : null}
          </View>
        </View>
      ) : null}

      <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 8 }, cardShadow]}>
        <View style={{ gap: 4 }}>
          <Txt m weight="700">
            {ar ? "متفق عليه — لم يُنفذ بعد" : "Agreed — still to do"}
          </Txt>
          <Txt size={13} color="#64748B" lh={1.5}>
            {ar ? "علاج وافق عليه المريض. اضغط على العلاج عند تنفيذه، وينتقل إلى السجل." : "Work the patient said yes to. Tap a job when you do it, and it moves to History."}
          </Txt>
        </View>
        {view.from ? (
          <View style={{ alignSelf: "flex-start", height: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: "#DCFCE7", justifyContent: "center" }}>
            <Txt size={13} weight="600" color="#166534">
              {view.from}
            </Txt>
          </View>
        ) : null}
        {view.ring ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 }}>
            <ProgressRing share={view.ring.share} pct={view.ring.pct} label={view.ring.text} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt weight="700">{view.ring.text}</Txt>
              <Txt size={13} color="#64748B">
                {view.ring.sub}
              </Txt>
            </View>
          </View>
        ) : null}
        {!view.rows.length ? (
          <Txt color="#475569" lh={1.5}>
            {ar ? "لا شيء متفق عليه بعد. ابدأ أحد الاختيارات بالأسفل، أو أضف علاجًا واحدًا." : "Nothing agreed yet. Start one of the plan options below, or add a single job."}
          </Txt>
        ) : null}
        {view.rows.map((r) => (
          <Press key={r.key} onPress={() => onJob(r.tap)} disabled={!canWrite} accessibilityLabel={`${r.tooth} ${r.name} · ${r.sub}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingVertical: 4 }}>
            <ToothBadge tooth={r.tooth} art={r.art} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt lh={1.35}>{r.name}</Txt>
              <Txt size={13} color="#64748B">
                {r.sub}
              </Txt>
            </View>
            {r.price ? (
              <Txt m weight="600">
                {r.price}
              </Txt>
            ) : null}
            {canWrite ? <Icon name={ar ? "chevronLeft" : "chevronRight"} size={18} color="#94A3B8" width={2.4} /> : null}
          </Press>
        ))}
        {canWrite ? (
          <Press onPress={onAdd} style={[dashed, { height: 52, marginTop: 4, borderRadius: 16, flexDirection: "row", gap: 8 }]}>
            <Icon name="plus" size={18} width={2.4} />
            <Txt weight="600">{ar ? "أضف للخطة" : "Add to plan"}</Txt>
          </Press>
        ) : null}
        {view.total ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 12, borderTopWidth: 1, borderTopColor: "#E2E8F0" }}>
            <Txt size={13} weight="600" color="#64748B">
              {ar ? "إجمالي الباقي" : "Total still to do"}
            </Txt>
            <Txt m size={20} weight="700">
              {view.total}
            </Txt>
          </View>
        ) : null}
      </View>

      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8, paddingTop: 12, paddingHorizontal: 4 }}>
        <Txt m weight="700">
          {ar ? "اختيارات الخطة" : "Plan options"}
        </Txt>
        <Txt size={13} color="#64748B">
          {view.cardsHint}
        </Txt>
      </View>
      {!view.cards.length ? (
        <View style={{ padding: 16, borderRadius: 20, backgroundColor: "#FFFFFF" }}>
          <Txt color="#475569" lh={1.5}>
            {ar ? "لا توجد اختيارات بعد. أنشئ اختيارًا واعرضه على المريض." : "No options yet. Make one and show it to the patient."}
          </Txt>
        </View>
      ) : null}
      {view.cards.map((c) => {
        const look = PILL[c.pill];
        const chosen = c.pill === "chosen" || c.pill === "finished";
        return (
          <Press key={`${c.planId}:${c.optionId}`} onPress={() => onOption(c)} accessibilityLabel={`${c.letter} · ${c.title} · ${c.pillText}`} style={[{ gap: 12, padding: 16, borderRadius: 20, backgroundColor: "#FFFFFF", borderWidth: chosen ? 2 : 1, borderColor: chosen ? "#16A34A" : "transparent" }, cardShadow]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: look.badge, alignItems: "center", justifyContent: "center" }}>
                <Txt m weight="700" color={look.badgeInk}>
                  {c.letter}
                </Txt>
              </View>
              <Txt weight="600" lh={1.3} style={{ flex: 1, minWidth: 0 }}>
                {c.title}
              </Txt>
              <View style={{ height: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: look.bg, justifyContent: "center" }}>
                <Txt size={13} weight="600" color={look.ink}>
                  {c.pillText}
                </Txt>
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 4 }}>
              {c.teeth.map((tooth) => (
                <Tooth key={tooth.code} layers={tooth.layers} flip={tooth.flip} width={30} height={46} />
              ))}
              <View style={{ flex: 1 }} />
              {c.total ? (
                <Txt m size={20} weight="700">
                  {c.total}
                </Txt>
              ) : null}
            </View>
            <Txt size={13} color="#64748B">
              {c.meta}
            </Txt>
          </Press>
        );
      })}
      {aiBusy ? (
        <View accessibilityRole="alert" style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#F5F3FF" }}>
          <Spark />
          <Txt weight="600" color="#5B21B6">
            {ar ? "الذكاء الاصطناعي بيقرأ الشارت…" : "The AI is reading the chart…"}
          </Txt>
        </View>
      ) : null}
      {canWrite ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Press onPress={onNewOption} style={[dashed, { flex: 1, height: 52, borderRadius: 16 }]}>
            <Txt weight="600" numberOfLines={1}>
              {ar ? "+ اختيار جديد" : "+ New option"}
            </Txt>
          </Press>
          <Press onPress={onSuggest} disabled={aiBusy} accessibilityState={{ busy: aiBusy }} style={{ flex: 1, height: 52, borderRadius: 16, borderWidth: 1, borderColor: "#DDD6FE", backgroundColor: "#F5F3FF", alignItems: "center", justifyContent: "center", opacity: aiBusy ? 0.6 : 1 }}>
            <Txt weight="600" color="#5B21B6" numberOfLines={1}>
              {ar ? "✦ اقتراح بالذكاء الاصطناعي" : "✦ Suggest with AI"}
            </Txt>
          </Press>
        </View>
      ) : null}
      {view.canShow ? (
        <Press onPress={onShow} style={{ height: 56, borderRadius: 16, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon name="person" size={20} color="#FFFFFF" width={2.2} />
          <Txt weight="600" color="#FFFFFF">
            {ar ? "اعرض الاختيارات على المريض" : "Show the options to the patient"}
          </Txt>
        </Press>
      ) : null}
    </View>
  );
}
