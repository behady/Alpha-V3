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
   * The three screens that became tabs of /ai — the brief, the WhatsApp send queue and patient
   * no-shows. Old links land on the right tab instead of a 404.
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
      { source: "/messages", destination: "/ai?tab=messages", permanent: false },
      { source: "/ai/briefing", destination: "/ai?tab=brief", permanent: false },
      { source: "/ai/attendance", destination: "/ai?tab=noshows", permanent: false },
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
