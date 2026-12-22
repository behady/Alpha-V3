import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Delete your account — Alpha Dental",
  description: "How to ask for your Alpha Dental account and its data to be deleted.",
};

/**
 * Public account-deletion page, the web link Google Play requires for apps with sign-in
 * (Alpha Dental Dentist, Alpha Dental Desk). Static and bilingual like /privacy.
 *
 * Requests are handled by hand from the email below. Removing someone from a clinic's Team page
 * (/api/delete-user) only takes away their access to that clinic; it does not delete the login,
 * so a full deletion goes through the email route.
 */

const CONTACT_EMAIL = "behady2014@gmail.com";
const MAILTO = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Delete my Alpha Dental account")}`;

function H({ children }: { children: ReactNode }) {
  return <h3 className="text-base font-black text-ink mt-6 mb-2">{children}</h3>;
}

function Mail() {
  return (
    <a href={MAILTO} className="text-teal-700 font-bold">
      {CONTACT_EMAIL}
    </a>
  );
}

export default function DeleteAccountPage() {
  return (
    <main className="min-h-screen bg-surface-subtle py-10 px-4">
      <div className="max-w-2xl mx-auto bg-surface rounded-3xl border border-line shadow-sm p-8 space-y-10">
        <section>
          <h1 className="text-2xl font-black text-ink mb-1">Delete your Alpha Dental account</h1>
          <p className="text-xs text-slate-400 font-semibold mb-6">
            For the Alpha Dental website and the Alpha Dental Dentist and Alpha Dental Desk apps
          </p>

          <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
            <H>If you work at a clinic</H>
            <ol className="list-decimal ps-5 space-y-1">
              <li>
                Email <Mail /> from the email you sign in with, and write &quot;Delete my
                account&quot;.
              </li>
              <li>We reply to confirm it is you.</li>
              <li>We delete your account within 30 days and email you when it is done.</li>
            </ol>
            <p>
              If you only want to stop working with one clinic, ask its manager to remove you from the
              Team page. That takes away your access to that clinic straight away.
            </p>

            <H>What is deleted</H>
            <p>
              Your login, name, email, phone number, notification tokens, and the clinics you were
              linked to.
            </p>

            <H>What the clinic keeps</H>
            <p>
              The work you recorded in patient files, appointments, payments and your clock-in times
              stay with the clinic, because they are part of its medical and money records. Your name
              stays on them as the person who did that work.
            </p>

            <H>If you own a clinic</H>
            <p>
              Email <Mail /> and ask to close the clinic. We can send you a copy of your data first.
              Then we delete the clinic and all its data within 30 days.
            </p>

            <H>If you are a patient</H>
            <p>
              Your file belongs to your clinic, so contact the clinic first. You can also email{" "}
              <Mail /> and we will handle it with the clinic.
            </p>

            <h3 id="facebook" className="text-base font-black text-ink mt-6 mb-2">
              If you messaged a clinic on Facebook or Instagram
            </h3>
            <p>
              When you message a clinic&apos;s Facebook Page or Instagram account, the clinic keeps
              your messages, your name as Meta shows it, and the ID Meta gives that conversation, so
              it can answer you and book your visit. To have them deleted:
            </p>
            <ol className="list-decimal ps-5 space-y-1">
              <li>
                Email <Mail /> with the clinic&apos;s name and the name on your Facebook or Instagram
                account, or send the clinic the word &quot;stop&quot; and then ask it to delete your
                chat.
              </li>
              <li>We delete the conversation, your name and the Meta ID within 30 days and confirm.</li>
            </ol>
            <p>
              If you also became a patient, the clinic keeps your medical file as described above.
            </p>

            <p className="pt-2">
              More in our{" "}
              <a href="/privacy" className="text-teal-700 font-bold">
                privacy policy
              </a>
              .
            </p>
          </div>
        </section>

        <section dir="rtl">
          <h2 className="text-2xl font-black text-ink mb-1">امسح حسابك على ألفا دنتال</h2>
          <p className="text-xs text-slate-400 font-semibold mb-6">
            لموقع ألفا دنتال وتطبيقي Alpha Dental Dentist و Alpha Dental Desk
          </p>

          <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
            <H>لو بتشتغل في عيادة</H>
            <ol className="list-decimal ps-5 space-y-1">
              <li>
                ابعت إيميل على <Mail /> من الإيميل اللي بتدخل بيه، واكتب &quot;امسح حسابي&quot;.
              </li>
              <li>هنرد عليك نتأكد إنه انت.</li>
              <li>هنمسح حسابك خلال ٣٠ يوم ونبعتلك إيميل لما يخلص.</li>
            </ol>
            <p>
              لو عايز بس تبطل شغل مع عيادة واحدة، اطلب من مدير العيادة يشيلك من صفحة الفريق. ده بيقفل
              دخولك على العيادة دي على طول.
            </p>

            <H>إيه اللي بيتمسح</H>
            <p>بيانات الدخول، الاسم، الإيميل، رقم التليفون، أكواد الإشعارات، والعيادات اللي كنت مربوط بيها.</p>

            <H>إيه اللي بيفضل مع العيادة</H>
            <p>
              الشغل اللي سجلته في ملفات المرضى، والمواعيد، والمدفوعات، ومواعيد حضورك بتفضل مع العيادة،
              لأنها جزء من سجلاتها الطبية والمالية. واسمك بيفضل عليها كالشخص اللي عمل الشغل ده.
            </p>

            <H>لو انت صاحب عيادة</H>
            <p>
              ابعت إيميل على <Mail /> واطلب قفل العيادة. نقدر نبعتلك نسخة من بياناتك الأول، وبعدين
              نمسح العيادة وكل بياناتها خلال ٣٠ يوم.
            </p>

            <H>لو انت مريض</H>
            <p>
              ملفك ملك عيادتك، فكلم العيادة الأول. وتقدر كمان تبعتلنا على <Mail /> واحنا هنتصرف مع
              العيادة.
            </p>

            <H>لو بعت رسالة للعيادة على فيسبوك أو إنستجرام</H>
            <p>
              لما تبعت رسالة لصفحة العيادة على فيسبوك أو حسابها على إنستجرام، العيادة بتحتفظ برسايلك،
              واسمك زي ما Meta بتظهره، والرقم اللي Meta بتديه للمحادثة، علشان ترد عليك وتحجزلك. علشان
              تمسحهم: ابعت إيميل على <Mail /> باسم العيادة واسم حسابك على فيسبوك أو إنستجرام، وهنمسح
              المحادثة واسمك والرقم ده خلال ٣٠ يوم ونأكدلك.
            </p>

            <p className="pt-2">
              تفاصيل أكتر في{" "}
              <a href="/privacy" className="text-teal-700 font-bold">
                سياسة الخصوصية
              </a>
              .
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
