import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Privacy Policy — Alpha Dental",
  description:
    "What Alpha Dental and its phone apps collect, why, who processes it, and how to have it deleted.",
};

/**
 * Public privacy policy. Linked from Google Play (Alpha Dental Dentist, Alpha Dental Desk), Meta
 * lead forms and app review, and anywhere else a policy URL is needed. Deliberately static,
 * bilingual and dependency-free: no auth, no client JS, nothing to break.
 *
 * Keep it true to the apps: if a phone app gains a permission or the platform gains a service
 * provider, this page must say so before that build goes to the store.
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

function DeleteLink({ children }: { children: ReactNode }) {
  return (
    <a href="/delete-account" className="text-teal-700 font-bold">
      {children}
    </a>
  );
}

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-surface-subtle py-10 px-4">
      <div className="max-w-2xl mx-auto bg-surface rounded-3xl border border-line shadow-sm p-8 space-y-10">
        <section>
          <h1 className="text-2xl font-black text-ink mb-1">Privacy Policy</h1>
          <p className="text-xs text-slate-400 font-semibold mb-6">Alpha Dental — last updated {UPDATED_EN}</p>

          <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
            <p>
              Alpha Dental is software that dental clinics use to run their day: the website at
              alphadental.app and the phone apps <strong>Alpha Dental Dentist</strong> and{" "}
              <strong>Alpha Dental Desk</strong>. This page explains what information they hold, why,
              and how to have it removed.
            </p>

            <H>Who is responsible for the information</H>
            <p>
              Patient information belongs to the clinic that records it. The clinic decides what is
              written in a patient&apos;s file. Alpha Dental stores and processes it on the
              clinic&apos;s behalf, only to provide the service to that clinic.
            </p>

            <H>What we collect</H>
            <p>
              <strong>Clinic staff</strong> (owners, dentists, reception, assistants): name, email,
              phone number, role in the clinic, and the Google account used to sign in. When you
              clock in or out, the location of your phone at that moment. A notification token so
              the app can alert you, your phone model and app version, and error reports when
              something breaks.
            </p>
            <p>
              <strong>Patients</strong> (entered by the clinic): name, phone number, age or date of
              birth, gender, medical history, dental chart, treatment plans, clinical notes, x-rays
              and photos, appointments, payments and receipts, insurance details, and messages
              exchanged with the clinic on WhatsApp or SMS.
            </p>
            <p>
              <strong>People who contact a clinic</strong> through a form, ad or message: name,
              phone number and, optionally, the service asked about, so the clinic can reply.
            </p>

            <H>Messages on Facebook and Instagram</H>
            <p>
              A clinic can connect its Facebook Page and Instagram account so it answers messages in
              Alpha Dental. When you message that Page or account, we receive from Meta: the ID Meta
              gives the conversation, your public name, and the messages, photos and voice notes you
              send. We use them only so the clinic (and, if the clinic switches it on, its automatic
              assistant) can answer you, book your visit and keep the conversation in its records.
              We do not use them for ads, do not sell them, and do not share them with any other
              clinic. Send &quot;stop&quot; at any time and no more automatic messages are sent. To
              have this data deleted, see{" "}
              <a href="/delete-account#facebook" className="text-teal-700 font-bold">
                deleting Facebook and Instagram messages
              </a>
              .
            </p>

            <H>What the phone apps ask permission for</H>
            <ul className="list-disc ps-5 space-y-1">
              <li>
                <strong>Location:</strong> checked only at the moment you tap clock in or clock out,
                to confirm you are at the clinic. Never in the background.
              </li>
              <li>
                <strong>Microphone</strong> (Dentist app only): only after you tap a note&apos;s speak
                button. Your phone&apos;s own speech service turns your words into text. We keep the
                text, not the sound.
              </li>
              <li>
                <strong>Camera and photos:</strong> only when you choose to add a picture, such as an
                x-ray, to a patient&apos;s file.
              </li>
              <li>
                <strong>Notifications:</strong> to tell you about bookings, arrivals, messages and
                tasks.
              </li>
            </ul>

            <H>How we use it</H>
            <p>
              Only to run the clinic&apos;s work: bookings, patient files, treatment, payments,
              reminders and messages. We do <strong>not</strong> sell information, show ads, or track
              you across other apps or websites.
            </p>

            <H>Who processes it for us</H>
            <ul className="list-disc ps-5 space-y-1">
              <li>
                <strong>Google Firebase and Google Cloud:</strong> stores the data, signs you in and
                delivers notifications.
              </li>
              <li>
                <strong>Vercel:</strong> hosts the website.
              </li>
              <li>
                <strong>Sentry:</strong> receives error reports so we can fix problems.
              </li>
              <li>
                <strong>Anthropic (Claude) and Google (Gemini):</strong> AI services, used only when
                the clinic uses an AI feature such as the assistant, WhatsApp auto-replies, or reading
                an x-ray or a document. Only what that task needs is sent.
              </li>
              <li>
                <strong>Meta (WhatsApp, Facebook Messenger and Instagram):</strong> carries the
                messages a clinic sends to and receives from its patients.
              </li>
            </ul>
            <p>We share information with no one else, unless the law requires it.</p>

            <H>How it is protected</H>
            <p>
              Information is encrypted while it travels and while it is stored. Each clinic sees only
              its own records, and inside a clinic each person sees only what their role allows.
            </p>

            <H>How long we keep it, and deleting it</H>
            <p>
              We keep information while the clinic uses Alpha Dental. Staff can ask for their account
              to be deleted at any time: see <DeleteLink>how to delete your account</DeleteLink>. A
              clinic that stops using Alpha Dental can ask for a copy of its data and then for all of
              it to be deleted.
            </p>

            <H>Children</H>
            <p>
              The apps are made for clinic staff, who are adults. A clinic may keep records for
              patients who are children, with a parent&apos;s or guardian&apos;s agreement.
            </p>

            <H>Your rights</H>
            <p>
              You can ask to see, correct or delete your information. Patients should contact their
              clinic first, because the clinic holds their file. You can also email us at <Mail /> and
              we will handle it with the clinic.
            </p>

            <H>Changes</H>
            <p>When this policy changes, we update it here and change the date at the top.</p>
          </div>
        </section>

        <section dir="rtl">
          <h2 className="text-2xl font-black text-ink mb-1">سياسة الخصوصية</h2>
          <p className="text-xs text-slate-400 font-semibold mb-6">ألفا دنتال — آخر تحديث {UPDATED_AR}</p>

          <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
            <p>
              ألفا دنتال برنامج بتستخدمه عيادات الأسنان علشان تدير شغلها اليومي: الموقع alphadental.app
              وتطبيقات الموبايل <strong>Alpha Dental Dentist</strong> و<strong>Alpha Dental Desk</strong>.
              الصفحة دي بتوضح إيه البيانات اللي بنحفظها، وليه، وإزاي تطلب مسحها.
            </p>

            <H>مين المسؤول عن البيانات</H>
            <p>
              بيانات المريض ملك العيادة اللي سجلتها، والعيادة هي اللي بتقرر إيه اللي يتكتب في ملفه.
              ألفا دنتال بتحفظ البيانات دي وتشغّلها لحساب العيادة، وبس علشان تقدم الخدمة للعيادة دي.
            </p>

            <H>إيه البيانات اللي بنجمعها</H>
            <p>
              <strong>فريق العيادة</strong> (صاحب العيادة، الدكاترة، الاستقبال، المساعدين): الاسم،
              الإيميل، رقم التليفون، الدور في العيادة، وحساب جوجل اللي بتدخل بيه. لما تسجل حضور أو
              انصراف، مكان الموبايل في اللحظة دي بس. كود الإشعارات علشان التطبيق يبعتلك تنبيهات، نوع
              الموبايل ونسخة التطبيق، وتقارير الأخطاء لما حاجة تقف.
            </p>
            <p>
              <strong>المرضى</strong> (العيادة هي اللي بتسجلها): الاسم، رقم التليفون، السن أو تاريخ
              الميلاد، النوع، التاريخ المرضي، شارت الأسنان، خطط العلاج، ملاحظات الكشف، الأشعة والصور،
              المواعيد، المدفوعات والإيصالات، بيانات التأمين، والرسايل مع العيادة على واتساب أو SMS.
            </p>
            <p>
              <strong>اللي بيتواصل مع العيادة</strong> من فورم أو إعلان أو رسالة: الاسم، رقم التليفون،
              واختيارياً الخدمة اللي بيسأل عنها، علشان العيادة ترد عليه.
            </p>

            <H>الرسايل على فيسبوك وإنستجرام</H>
            <p>
              العيادة تقدر تربط صفحتها على فيسبوك وحسابها على إنستجرام علشان ترد على الرسايل من ألفا
              دنتال. لما تبعت رسالة للصفحة دي، بيوصلنا من Meta: الرقم اللي Meta بتديه للمحادثة، اسمك
              العام، والرسايل والصور والفويسات اللي بتبعتها. بنستخدمهم بس علشان العيادة (ومساعدها الآلي لو
              العيادة شغّلته) ترد عليك وتحجزلك وتحتفظ بالمحادثة في سجلاتها. مش بنستخدمهم في إعلانات، ومش
              بنبيعهم، ومش بنشاركهم مع أي عيادة تانية. ابعت &quot;إيقاف&quot; في أي وقت ومش هيوصلك رسايل
              آلية تاني. علشان تمسح البيانات دي شوف{" "}
              <a href="/delete-account#facebook" className="text-teal-700 font-bold">
                مسح رسايل فيسبوك وإنستجرام
              </a>
              .
            </p>

            <H>الأذونات اللي تطبيقات الموبايل بتطلبها</H>
            <ul className="list-disc ps-5 space-y-1">
              <li>
                <strong>المكان:</strong> بيتشاف بس لحظة ما تدوس تسجيل حضور أو انصراف، علشان نتأكد إنك
                في العيادة. أبداً مش في الخلفية.
              </li>
              <li>
                <strong>الميكروفون</strong> (تطبيق الدكتور بس): بس بعد ما تدوس زرار الكلام في الملاحظة.
                خدمة الكلام اللي في موبايلك بتحول كلامك لكتابة. إحنا بنحفظ الكتابة، مش الصوت.
              </li>
              <li>
                <strong>الكاميرا والصور:</strong> بس لما تختار تضيف صورة، زي أشعة، لملف المريض.
              </li>
              <li>
                <strong>الإشعارات:</strong> علشان نبلغك بالحجوزات ووصول المرضى والرسايل والمهام.
              </li>
            </ul>

            <H>بنستخدمها في إيه</H>
            <p>
              بس في شغل العيادة: الحجز، ملفات المرضى، العلاج، المدفوعات، التذكيرات والرسايل. إحنا{" "}
              <strong>مش</strong> بنبيع بيانات، ومش بنعرض إعلانات، ومش بنتابعك على تطبيقات أو مواقع
              تانية.
            </p>

            <H>مين بيشغّل البيانات معانا</H>
            <ul className="list-disc ps-5 space-y-1">
              <li>
                <strong>Google Firebase و Google Cloud:</strong> حفظ البيانات، تسجيل الدخول، وتوصيل
                الإشعارات.
              </li>
              <li>
                <strong>Vercel:</strong> استضافة الموقع.
              </li>
              <li>
                <strong>Sentry:</strong> تقارير الأخطاء علشان نصلّح المشاكل.
              </li>
              <li>
                <strong>Anthropic (Claude) و Google (Gemini):</strong> خدمات ذكاء اصطناعي، بتشتغل بس لما
                العيادة تستخدم ميزة ذكاء اصطناعي زي المساعد، أو الرد الآلي على واتساب، أو قراية أشعة أو
                ورقة. بيتبعت بس اللي المهمة دي محتاجاه.
              </li>
              <li>
                <strong>Meta (واتساب وماسنجر وإنستجرام):</strong> بتوصّل الرسايل بين العيادة والمرضى.
              </li>
            </ul>
            <p>مش بنشارك البيانات مع أي حد تاني، إلا لو القانون طلب كده.</p>

            <H>إزاي البيانات محمية</H>
            <p>
              البيانات متشفرة وهي بتتنقل وكمان وهي متخزنة. كل عيادة بتشوف سجلاتها هي بس، وجوه العيادة
              كل واحد بيشوف اللي دوره يسمح بيه بس.
            </p>

            <H>بنحتفظ بيها قد إيه، والمسح</H>
            <p>
              بنحتفظ بالبيانات طول ما العيادة بتستخدم ألفا دنتال. أي حد من فريق العيادة يقدر يطلب مسح
              حسابه في أي وقت: شوف <DeleteLink>إزاي تمسح حسابك</DeleteLink>. والعيادة اللي بتبطل تستخدم
              ألفا دنتال تقدر تطلب نسخة من بياناتها وبعدين تطلب مسحها كلها.
            </p>

            <H>الأطفال</H>
            <p>
              التطبيقات معمولة لفريق العيادة، وهما كبار. العيادة ممكن تحتفظ بملفات لمرضى أطفال، بموافقة
              ولي الأمر.
            </p>

            <H>حقوقك</H>
            <p>
              تقدر تطلب تشوف بياناتك أو تعدلها أو تمسحها. المريض يكلم عيادته الأول، لأن العيادة هي اللي
              معاها ملفه. وتقدر كمان تبعتلنا على <Mail /> واحنا هنتصرف مع العيادة.
            </p>

            <H>التعديلات</H>
            <p>لو السياسة دي اتغيرت، هنحدثها هنا ونغير التاريخ اللي فوق.</p>
          </div>
        </section>
      </div>
    </main>
  );
}
