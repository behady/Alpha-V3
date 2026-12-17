# Google Play page — Alpha Dental for dentists

Draft text for the store page and the privacy statement. **Nothing here is published.** The owner
reads it, changes what he wants, and it goes on Google Play from his own Play account. The privacy
text is a plain-language draft, not legal advice: have it read by whoever checks the website's policy.

## The listing

| Field | Text |
| --- | --- |
| App name (30) | Alpha Dental — Dentist |
| Short description (80) | Your clinic day on your phone: patients, charts, notes, plans and lab work. |
| Category | Medical |
| Contact email | (the clinic system's support address) |
| Privacy policy link | the website's `/privacy` page, with the section below added |

**Arabic name:** ألفا دنتال — الطبيب
**Arabic short description:** يومك في العيادة على موبايلك: المرضى، الشارت، الملاحظات، الخطط والمعمل.

### Full description (English)

Alpha Dental for dentists is the phone side of the Alpha Dental clinic system. It is for dentists
whose clinic already uses Alpha Dental; you sign in with the account your clinic gave you.

- **Today**: who is next, who is waiting and for how long, and one tap to start or finish a visit.
- **The patient file**: medical alerts first, then history, the tooth chart, photos and x-rays, the
  treatment plan and the money the patient owes.
- **Procedure notes**: tap the teeth, pick the treatment from your clinic's price list, speak or
  type the details, add a photo.
- **Treatment plans**: build options, let the AI suggest one from the chart, show them to the
  patient and send the chosen one on WhatsApp.
- **Lab work**: order a case, see when it is due, get told when it arrives.
- **Follow-up notes**: leave the desk a call to make, or yourself a reminder.
- **Me**: clock in and out at the clinic, your month, your lab cases, your alerts.
- English and Arabic.

The app shows only what your role in the clinic allows.

### الوصف الكامل (عربي)

تطبيق ألفا دنتال للأطباء هو نسخة الموبايل من نظام ألفا دنتال لإدارة العيادات. التطبيق للأطباء اللي
عيادتهم شغالة على ألفا دنتال، والدخول بالحساب اللي العيادة عملته لك.

- **اليوم**: مين الدور عليه، مين مستني وبقاله قد إيه، وضغطة واحدة تبدأ أو تنهي الزيارة.
- **ملف المريض**: التنبيهات الطبية أولًا، ثم السجل، شارت الأسنان، الصور والأشعة، خطة العلاج وحساب المريض.
- **ملاحظة الإجراء**: اختار الأسنان، اختار العلاج من قايمة أسعار عيادتك، قول أو اكتب التفاصيل، وضيف صورة.
- **خطط العلاج**: اعمل اختيارات، خلّي الذكاء الاصطناعي يقترح من الشارت، اعرضها على المريض وابعتها واتساب.
- **المعمل**: اطلب شغل معمل، اعرف ميعاده، ويوصلك تنبيه لما يوصل.
- **ملاحظات المتابعة**: سيب للاستقبال مكالمة تتعمل، أو لنفسك تذكير.
- **أنا**: الحضور والانصراف من العيادة، شهرك، شغل المعمل بتاعك، وتنبيهاتك.
- عربي وإنجليزي.

التطبيق بيعرض بس اللي دورك في العيادة يسمح بيه.

## What the app asks the phone for, and why

| Permission | When it is asked | Why |
| --- | --- | --- |
| Notifications | once, after signing in | arrivals, lab cases, notes due |
| Location (while using the app) | when clocking in or out, only in clinics that check it | to see the phone is at the clinic; it is read at that moment and not followed |
| Microphone | the first tap on a speak button | Android's speech service turns the words into the note's text; the app keeps no recording |
| Camera / photos | adding a picture to a patient's file | the picture is stored in the clinic's own records |
| Storage (old Android versions only) | with the camera | to hand the picture to the app |

## Google Play "Data safety" form — the facts to fill it from

- **Account**: email and name, to sign in (Firebase sign-in, email or Google).
- **Patients' records** (names, phone numbers, health and treatment details, pictures): shown and
  written on behalf of the clinic, which owns them. Stored in the clinic's Alpha Dental database
  (Google Cloud / Firebase). Sent encrypted. Not sold, not used for advertising.
- **Location**: approximate/precise, only at clock-in/out, kept as part of the attendance record
  where the clinic switched the check on.
- **Voice**: handled by the phone's speech service to produce text; the app stores only the text.
- **Device id for alerts**: the notification token, removed at sign-out.
- **AI suggestions**: when the dentist asks for one, the patient's chart is sent to the clinic
  system's AI provider to write the suggestion.
- **Deleting data**: a clinic removes a staff account or a patient's record from the website;
  requests go to the support address.
- No ads. No tracking across other apps.

## Privacy text to add to the website's policy (draft)

**The Alpha Dental phone apps.** Staff of a clinic that uses Alpha Dental can sign in to our phone
apps with their clinic account. The apps show and save the same clinic records as the website, under
the same roles and permissions. In addition, the app may use: the phone's **location**, only at the
moment you clock in or out and only if your clinic checks attendance by place; the **microphone**,
only after you tap a speak button, to turn what you say into a note's text through your phone's
speech service — we keep the text, not a recording; the **camera or photo library**, when you add a
picture to a patient's file; and **notifications**, to tell you about your patients, lab cases and
notes. Signing out removes the phone from your alerts.

**تطبيقات ألفا دنتال على الموبايل.** موظفو العيادات اللي بتستخدم ألفا دنتال يقدروا يدخلوا تطبيقات
الموبايل بحساب العيادة. التطبيقات بتعرض وتحفظ نفس سجلات العيادة الموجودة على الموقع، وبنفس الأدوار
والصلاحيات. وكمان التطبيق ممكن يستخدم: **مكان الموبايل** وقت تسجيل الحضور أو الانصراف بس، ولو عيادتك
بتراجع الحضور بالمكان؛ **الميكروفون** بعد ما تضغط زر الكلام بس، عشان يحوّل كلامك لنص الملاحظة عن
طريق خدمة الكلام في موبايلك — بنحتفظ بالنص مش بتسجيل؛ **الكاميرا أو الصور** لما تضيف صورة لملف
مريض؛ و**التنبيهات** عشان نبلغك بمرضاك وشغل المعمل وملاحظاتك. تسجيل الخروج بيشيل الموبايل من تنبيهاتك.

## Still needed from the owner before publishing

1. A Google Play developer account (his own; a one-time fee to Google).
2. Screenshots from his phone (at least two), taken from the trial APK.
3. A yes on the texts above, and the privacy section added to the website's `/privacy` page.
4. The app signed with the kept upload key (outside the repo) and built as an `.aab`.
