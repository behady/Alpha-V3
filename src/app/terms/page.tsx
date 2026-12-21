import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Terms of Service — Alpha Dental",
  description: "The terms for clinics using Alpha Dental and its connected messaging channels.",
};

/**
 * Public terms of service. Meta's app settings and App Review need a real terms URL, as do the
 * store listings. Static and bilingual like /privacy and /delete-account: no auth, no client JS.
 */

const CONTACT_EMAIL = "behady2014@gmail.com";
const UPDATED_EN = "21 December 2026";
const UPDATED_AR = "٢١ ديسمبر ٢٠٢٦";

function H({ children }: { children: ReactNode }) {
  return <h3 className="text-base font-black text-ink mt-6 mb-2">{children}</h3>;
}

function Mail() {
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} className="text-teal-700 font-bold">
      {CONTACT_EMAIL}
    </a>
  );
}

function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="text-teal-700 font-bold">
      {children}
    </a>
  );
}

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-surface-subtle py-10 px-4">
      <div className="max-w-2xl mx-auto bg-surface rounded-3xl border border-line shadow-sm p-8 space-y-10">
        <section>
          <h1 className="text-2xl font-black text-ink mb-1">Terms of Service</h1>
          <p className="text-xs text-slate-400 font-semibold mb-6">Alpha Dental — last updated {UPDATED_EN}</p>

          <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
            <p>
              These terms apply to the Alpha Dental website at alphadental.app and the Alpha Dental
              Dentist and Alpha Dental Desk apps. By using them, a clinic and its staff agree to these
              terms.
            </p>

            <H>The service</H>
            <p>
              Alpha Dental helps dental clinics run bookings, patient files, treatment, payments,
              reminders, and conversations with patients on WhatsApp, Facebook Messenger and
              Instagram. Some features use AI and may make mistakes; the clinic stays responsible for
              medical decisions and for what it tells its patients.
            </p>

            <H>The clinic&apos;s responsibilities</H>
            <ul className="list-disc ps-5 space-y-1">
              <li>Give staff only the access their role needs, and keep sign-ins private.</li>
              <li>Record patient information lawfully and keep it accurate.</li>
              <li>
                Message only people who contacted the clinic or agreed to hear from it, and respect
                every request to stop.
              </li>
              <li>
                Follow the rules of Meta (WhatsApp, Facebook and Instagram) for the Pages and accounts
                it connects, including the time limits for replying.
              </li>
            </ul>

            <H>Not allowed</H>
            <p>
              Spam, misleading messages, selling or sharing patient data, trying to reach another
              clinic&apos;s data, or using the service against the law.
            </p>

            <H>Data</H>
            <p>
              A clinic&apos;s data belongs to the clinic. We process it only to provide the service,
              as described in our <A href="/privacy">privacy policy</A>. How to delete data is on{" "}
              <A href="/delete-account">this page</A>.
            </p>

            <H>Payment and ending</H>
            <p>
              Paid plans are billed as agreed with the clinic. A clinic can stop at any time and ask
              for a copy of its data. We may suspend an account that breaks these terms, after
              warning the clinic when we can.
            </p>

            <H>Limits</H>
            <p>
              We work to keep the service running and the data safe, but we cannot promise it will
              never stop or never be wrong. As far as the law allows, we are not liable for indirect
              losses.
            </p>

            <H>Contact and changes</H>
            <p>
              Questions: <Mail />. These terms follow the laws of Egypt. When they change, we update
              them here and change the date at the top.
            </p>
          </div>
        </section>

        <section dir="rtl">
          <h2 className="text-2xl font-black text-ink mb-1">شروط الاستخدام</h2>
          <p className="text-xs text-slate-400 font-semibold mb-6">ألفا دنتال — آخر تحديث {UPDATED_AR}</p>

          <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
            <p>
              الشروط دي على موقع ألفا دنتال alphadental.app وتطبيقي Alpha Dental Dentist و Alpha Dental
              Desk. استخدام العيادة وفريقها ليهم معناه الموافقة على الشروط دي.
            </p>

            <H>الخدمة</H>
            <p>
              ألفا دنتال بتساعد عيادات الأسنان في الحجز، ملفات المرضى، العلاج، المدفوعات، التذكيرات،
              والمحادثات مع المرضى على واتساب وماسنجر وإنستجرام. بعض المميزات بتستخدم ذكاء اصطناعي وممكن
              تغلط، والعيادة هي المسؤولة عن القرارات الطبية وعن كلامها مع مرضاها.
            </p>

            <H>مسؤولية العيادة</H>
            <ul className="list-disc ps-5 space-y-1">
              <li>تدي كل واحد في الفريق الصلاحيات اللي دوره محتاجها بس، وتحافظ على سرية الدخول.</li>
              <li>تسجل بيانات المرضى بشكل قانوني وصحيح.</li>
              <li>تبعت رسايل بس للي كلّم العيادة أو وافق، وتحترم أي طلب إيقاف.</li>
              <li>تلتزم بقواعد Meta (واتساب وفيسبوك وإنستجرام) للصفحات والحسابات اللي بتربطها، ومنها مدة الرد.</li>
            </ul>

            <H>ممنوع</H>
            <p>
              الرسايل المزعجة أو المضللة، بيع أو مشاركة بيانات المرضى، محاولة الوصول لبيانات عيادة تانية،
              أو استخدام الخدمة ضد القانون.
            </p>

            <H>البيانات</H>
            <p>
              بيانات العيادة ملك العيادة. إحنا بنشغّلها بس علشان نقدم الخدمة، زي ما في{" "}
              <A href="/privacy">سياسة الخصوصية</A>. وطريقة المسح في <A href="/delete-account">الصفحة دي</A>.
            </p>

            <H>الدفع والإنهاء</H>
            <p>
              الباقات المدفوعة بتتحاسب زي ما اتفقنا مع العيادة. العيادة تقدر توقف في أي وقت وتطلب نسخة من
              بياناتها. وممكن نوقف حساب بيخالف الشروط، بعد ما ننبه العيادة لو قدرنا.
            </p>

            <H>الحدود</H>
            <p>
              بنشتغل علشان الخدمة تفضل شغالة والبيانات آمنة، بس مش نقدر نوعد إنها عمرها ما تقف أو تغلط. وفي
              حدود القانون، مش مسؤولين عن الخسائر غير المباشرة.
            </p>

            <H>التواصل والتعديلات</H>
            <p>
              للأسئلة: <Mail />. الشروط دي تبع قوانين مصر. ولو اتغيرت، هنحدثها هنا ونغير التاريخ اللي فوق.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
