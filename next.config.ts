import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // The report PDFs read an Arabic font from public/fonts at runtime (lib/reports/staffReportPdf).
  // Serverless bundles only what the tracer sees, and a path built at runtime is not seen.
  outputFileTracingIncludes: {
    "/api/automation/staff-reports": ["./public/fonts/**/*"],
    "/api/notifications/raise": ["./public/fonts/**/*"],
    "/api/webhooks/meta-whatsapp": ["./public/fonts/**/*"],
    "/api/webhooks/whatsapp-inbound": ["./public/fonts/**/*"],
  },


  /**
   * Browser safety headers. The app may only be framed by itself, so no other website can lay an
   * invisible copy of it under its own buttons. The public pages (booking, review, referral) are
   * left out: a clinic may show its booking form inside its own website.
   */
  async headers() {
    const base = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ];
    return [
      { source: "/:path*", headers: base },
      { source: "/((?!book|review|refer).*)", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },

  /**
   * Old addresses that moved or were removed.
   *
   * Done here rather than with a `redirect()` in a page: those routes prerender to static HTML, so
   * the redirect only fires once the client router has hydrated — the visitor watches the dashboard
   * shell paint and then jump. A config redirect is answered before anything renders.
   *
   * Not permanent (308): a permanent redirect is cached by the browser forever, and these paths
   * are worth being able to take back.
   */
  async redirects() {
    return [
      // Removed 2026-12-22 (owner): the AI page, the Leads page and the Marketing page. Nobody had
      // opened them in a month. Old links, bookmarks and alerts land somewhere real instead of a 404:
      // a lead is a chat on the WhatsApp page, the rest go to the dashboard. (/api/ai/* is untouched:
      // these sources match page addresses only.)
      { source: "/ai", destination: "/", permanent: false },
      { source: "/ai/:path*", destination: "/", permanent: false },
      { source: "/messages", destination: "/", permanent: false },
      { source: "/marketing", destination: "/", permanent: false },
      // The old Ortho page (case list + case screen), removed 2026-12-22. Braces instalments live in
      // the patient file. /api/ortho is untouched: these match page addresses only.
      { source: "/ortho", destination: "/patients", permanent: false },
      { source: "/ortho/:id", destination: "/patients/:id", permanent: false },
      { source: "/leads", destination: "/chats", permanent: false },
      { source: "/chats/leads", destination: "/chats", permanent: false },
      // Message all patients, removed the same day.
      { source: "/chats/broadcast", destination: "/chats", permanent: false },
      // The team page left the time clock. The query (?staff=) is carried across by Next.
      { source: "/attendance/team", destination: "/team", permanent: false },
      // The WhatsApp page's AI tab joined the Bot tab as one "Auto-reply" tab; old links open on its AI step.
      { source: "/chats/ai", destination: "/chats/bot?step=ai", permanent: false },
      // The website's "Start your free trial" button points at /join. Only invite links (/join/<code>)
      // ever had a page, so the bare address was a 404; it now opens the sign-up form.
      { source: "/join", destination: "/login?signup=1", permanent: false },
      // The short address clinics are told for the phone apps; the page itself is on the website.
      { source: "/download", destination: "https://home.alphadental.app/download", permanent: false },
    ];
  },
};

// Without SENTRY_AUTH_TOKEN the wrapper skips source-map upload and changes nothing else, so a
// build with no Sentry account behind it (CI, a fresh clone) stays identical to before. The
// token, when added, is what turns minified browser stack traces back into readable code.
export default withSentryConfig(nextConfig, {
  silent: true,
  disableLogger: true,
  widenClientFileUpload: true,
});
