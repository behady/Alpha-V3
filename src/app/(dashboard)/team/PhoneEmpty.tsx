import { CalendarDays, Receipt } from "lucide-react";

/** "Nothing here", said so it cannot be taken for a page that failed to load. */
export default function PhoneEmpty({ icon, text }: { icon: "calendar" | "receipt"; text: string }) {
  const Icon = icon === "calendar" ? CalendarDays : Receipt;
  return (
    <div className="my-1 grid justify-items-center gap-2 rounded-2xl border-2 border-dashed border-line-strong px-4 py-6 text-center text-[13px] font-medium text-ink-muted">
      <Icon size={26} aria-hidden />
      {text}
    </div>
  );
}
