# Alpha Dental Desk — reception app for phones and tablets

Date: 2026-12-09 · Status: **prototype approved by the owner ("Good build", round 6)** · Nothing built.

Prototype: Design canvas "Alpha Dental Desk — prototype" (every page clickable, version 1796789788-bb42).

This is the first written design, made from the owner's answers on 2026-12-08/09. As with the Dentist app
(`2026-12-06-dentist-app-design.md`), the next step is a clickable, animated prototype on the Design canvas,
changed round by round with the owner. After that this document is rewritten with the real data, the
website changes and the build order. Until then the screens below are the agreed direction, not the final
layout.

## 1. What and why

A real app for **reception**, for iPhone, Android phones **and tablets**, on the same accounts and data as
alphadental.app. It is the second of three staff apps (Dentist → **Desk** → Assistant). Owners keep using
the website.

Success = a receptionist can run the whole reception day from a phone or a tablet: see what needs her now,
book and move patients, mark arrivals, take payments and send receipts, answer WhatsApp, make the day's
calls and recalls, handle the desk side of lab cases and insurance, and close the day.

## 2. How it is built

- **Two store apps, shared parts.** Alpha Dental Dentist and Alpha Dental Desk are two separate apps built
  from one React Native (Expo) project. Sign-in, the look, patient search, phone alerts, the patient file
  and the bad-internet handling are written once and used by both.
- Same Firebase project, accounts and rules as the website. Reads use live listeners; **every write goes
  through a website server route**, as decided for the Dentist app.
- Phone layout and a **tablet layout** (wider screens show more at once, e.g. all dentists side by side).

## 3. Who can sign in

| Role | Gets |
|---|---|
| Receptionist | The app, limited by her website permissions |
| Admin | The app, limited by their website permissions |
| Dentist | "This app is for the desk" + link to the Dentist app |
| Anyone else | "This app is for the desk" + "Open alphadental.app" + "Use another account" |

A page or button the person has no permission for is hidden (e.g. no Money page without money permission).
Clinic picker and sign-out work as in the Dentist app.

## 4. Getting around

A **horizontal scrolling bar** holds every page:

To-do · Calendar · Chats · Patients · Money · Calls & reminders · Recalls · Lab · Insurance · Me

Each person can **reorder the pages** (Me → Arrange pages, drag). On a tablet all pages fit without
scrolling.

## 5. Pages

### 5.1 To-do (first screen)

- **"Now" strip**, pinned on top: cards for things that have no booking time and stay until handled:
  - a patient checked in;
  - a patient waiting too long;
  - a new WhatsApp chat or ad lead;
  - a chat the bot handed over to a person;
  - **"Dr Sara is calling you to the room"** (shakes and glows until answered);
  - a dentist asking the desk something;
  - a lab order waiting for the desk;
  - a discount waiting for the owner's approval;
- **Timeline by time of day**, from now on: each booking shows what it needs (confirm, arrived, take
  payment, book next visit), with timed calls and reminders slotted in at their time.
- **Live waiting room**: a small drawn room (clock, plant, door) with up to 4 seated figures, one per waiting
  patient, name and minutes under each. Tap a figure to open the booking. Each figure plays one of **6 calm
  scenes** (coffee, phone, newspaper, headphones, dozing, phone call) and, from 15 minutes, one of **3
  impatient scenes** (shaking head, checking watch, arms crossed with steam). Each person changes scene about
  every 16 seconds, not all at once. Arrivals walk in through the door (it swings); a patient walks out when
  the dentist starts. Can be switched off in Me.

### 5.2 Calendar

- **Phone:** one dentist at a time. Dentist chips on top (All · Dr Sara · Dr Ehab…), swipe left and right to
  the next dentist. Drag a booking to move it.
- **Tablet:** all dentists side by side, like the website calendar.
- Tap a free time to book; tap a booking to open it.

### 5.3 Booking pop-up

**The same as the website booking pop-up, with all its tabs**, in a new design for phones and tablets with
motion (rises from the tapped card, tabs slide, time chips bounce in, a tick draws itself on Book).

Tabs: **Appointment · Service · Plan · Payment · Insurance · History.**

- **Service:** add a treatment with the Dentist app's teeth chart (old / ongoing / planned marks); agreed plan
  work shows as one-tap picks.
- **Plan (new tab, the desk's view of the treatment plans):** every plan of the patient as a card on top
  (Active / Finished), each treatment as a card with its teeth, payer, price, state and visits. The desk can:
  - **Start** a planned treatment → a confirm sheet says what happens: the price goes on the patient's
    balance, it is written in Clinical notes under the dentist, and it counts as today's visit. The treatment
    then appears **on the Payment tab as owed at once**. Charged once only (owner ruling: at Start or at
    booking, whichever comes first).
  - **Remove** a treatment: a reason is required (Patient refused / Done in another clinic / Dentist changed
    the plan / Other), with Undo. Removing a started one takes its price off the balance; money already paid
    stays as credit. The dentist sees who removed it and why.
  - **Change the dentist** of a whole treatment.
  - **Give one visit to another dentist** (e.g. "Fit the crown" → Dr Sara). That visit keeps its dentist if
    the main one changes later.
  - Cannot add treatments, change prices or discounts (dentist only). Finished plans are read-only; removed
    lines hide behind "Show removed".
- **Payment:** Owed · Paid · Total, ticked service list, Cash / Card / InstaPay. After a payment the receipt
  prints on screen; **Done returns to the Payment tab** with the new balance (it does not close the pop-up).

### 5.4 Arrival (check-in)

**Only the clinic team marks a patient as arrived** (owner ruling 2026-12-09: "don't make the patient do
anything"). The desk taps **Arrived** on the booking (To-do timeline, Calendar or the booking pop-up).
No door QR, no counter-tablet self check-in, no WhatsApp "I'm here" check-in.

Arrived → the dentist's app gets "patient waiting" (built in Dentist web part 1).

### 5.5 Money (follows money permissions)

Three tabs: **Today · Who owes · Expenses**. Cash movements only — never profit or margins.

- **Today:** a big "Cash in drawer" card (cash taken − cash paid out), small cards for Card, InstaPay,
  Expenses today and Net today ("all money in − out"), then today's money moves newest first. Tap a payment
  → Send receipt on WhatsApp / Print receipt. Tap an expense → its details and receipt photo.
- **Close the day** (yellow button, **new — the website does not have this yet**). **A per-clinic switch, off by
  default; only the owner turns it on** — clinics that don't want it keep working exactly as today and the
  Desk app hides the button. **Each clinic picks its closing time** (default midnight): payments after it count for
  the next day; a late-night clinic picks e.g. 2:00 AM so a 1:00 AM payment stays on that night's sheet. Three steps:
  1. count the drawer: type the total or tap + / − on 200 · 100 · 50 · 20 · 10 · 5 notes (adds up live);
  2. Should be vs Counted with a badge: Matches / Short X / Over X; a difference needs a reason (quick chips
     or typed);
  3. summary → Close the day → "Day closed · summary sent to the owner".
  After closing, today's list is locked ("Day closed at 9:42 PM by Hoda"); anything later goes on
  tomorrow's sheet. Only the owner can reopen a day (website). **The drawer starts every day empty**
  (owner ruling 2026-12-09), so "should be" = cash taken − cash paid out.
- **Who owes:** patients with a balance, biggest first, old balances flagged; Call / WhatsApp (ready reminder,
  editable) / Take payment (opens the booking pop-up on Payment).
- **Add an expense:** amount, category (Lab, Supplies, Cleaning, Food, Transport, Other), note, paid from
  Drawer or Card, receipt photo (AI receipt reader where the clinic has it on). A drawer expense counts the
  drawer number down.
- **Receipts:** sent to the patient's WhatsApp, and/or printed on the desk printer through the phone's
  normal printing (AirPrint / Android print). WhatsApp is **never sent by itself** unless the person turns on
  "Send receipts on WhatsApp by itself" in **Me → Settings in this app** (off by default).

### 5.6 Chats

- List: search, chips All · Unread · Leads · Patients; each row shows a Lead/Patient tag and a "Bot" mark when
  the bot is answering that chat.
- Chat: like WhatsApp — text, voice notes (hold to record), photos, files, read ticks, day separators, Arabic
  and English. **Ready answers** go into the message box first so the desk can check them before sending.
- **Bot on/off per chat** (switch in the chat header). If the desk types while the bot is on, the bot pauses
  in that chat and the desk takes over (owner confirmed 2026-12-09).
- Leads get a **Book** button (opens the booking pop-up with their name and phone); patients get **Open
  patient**. A photo of an insurance card can be saved to the patient's file.
- Lead grading (Hot / Warm / Cold), Message all and auto-reply settings stay on the website.

### 5.7 Patients

- Search by Arabic or English name, file number or any part of a phone number ("0155" finds +20155…).
- Chips: All · Today · Owes money · Insurance · New this week. Rows show allergy, balance, insurer and
  today's booking as small tags.
- Patient card: allergy banner, Call / WhatsApp, next visit, balance, insurance, last visits, and **Book ·
  Take payment · Plan · History** (each opens the booking pop-up on that tab).
- **+ New patient:** name, mobile (must be 11 digits starting 01; a number already on file shows "This number
  is Mona Adel's — open her file?" and blocks Save), gender, birth year, how they heard about us, insurance
  with **Scan the card**. Gets the next file number.

### 5.8 Calls & reminders

- The **same follow-up notes as the website's /notes page** (never a copy), grouped Overdue · Today ·
  Upcoming; chips All · Calls · Reminders · Mine.
- **Call** → after the call, "How did it go?": Booked (opens the booking pop-up) / Call later (1 hour,
  tomorrow, pick a day) / No answer (+2 hours, counts tries) / Not interested (reason required).
- Reminder cards: **Done** (Undo from "Done today") and **Snooze**.
- **Tomorrow's bookings not confirmed:** "Send reminders to all 6" → list → each flips to Sent.
- **+ New reminder:** text, Call or Reminder, for whom (me, a dentist, everyone), patient (optional), when.
- Notes dentists send to the desk (after-surgery calls etc.) land here.

### 5.9 Recalls

Groups (chips with counts): **Check-up due** (no visit for 6 months — clinic setting), **Unfinished plan**
(agreed plan work with no next visit booked), **Missed, not rebooked** (no-show or cancelled, nothing new
within a week), **Owes money**.

On each card:
- **Call** and write the answer: Booked / Call later / Not interested (hidden for 3 months, Undo) / No answer.
- **WhatsApp:** a ready message per group, editable; the patient's name fills in. On the official line a
  paid template is used (the fee amount is never shown).
- **Book now** on every group, Owes money included (owner ruling 2026-12-09).
- **Select → Send WhatsApp to N:** the message is shown first, then each card flips to Sent with a progress
  bar.

### 5.10 Lab

The desk's half of the dentist's lab orders (decided in the Dentist app design).
- Cards with a 4-step line: **Sent to lab → At the lab → Back at clinic → Fitted**; chips All · Late · This
  week · Back; late cases in red.
- **Mark back at clinic** → "Book the fitting?" opens the booking pop-up with the right reason.
- Call the lab / WhatsApp the lab ("Is case … ready?").
- Case details: shade, dentist's note, **lab fee (reception only)**, photo of the paper slip, step history.
- **+ Send a case:** patient, work, teeth, lab, dentist, due date (+5 / +7 / +10 / pick), shade, slip photo.
- Also: dentist change requests (call the lab, confirm the change) and remakes.

### 5.11 Insurance

- **Scan the card** with the camera; the existing AI reader fills insurer, member number and name.
- **Approvals** (AXA, NextCare…): see the approvals waiting, photograph the approval paper, fill in the
  approval number and the capped amount.
- **Each approved service** has three drop-downs, as on the website: **State** (Completed / Ongoing / Planned),
  **Dentist** (the first pick fills the other empty services) and **Visit** (link it to one of the patient's
  appointments, leave it not linked, or book a new visit from a short list of free times). Marking a service
  Ongoing or Completed links it to today's visit and charges the patient's part; Planned is not charged.
- **Discount on the patient's part**, per service: type a number and choose **%** or **EGP**, with an optional
  reason. It can never be more than the patient's part; the insurer still pays its part in full.
- **Dentist app gets the same pieces:** the patient file's Money tab shows the approvals with the same three
  drop-downs and the same typed discount, and in the Procedure note a co-pay insurer (AXA, MetLife) shows
  "insurer pays X · patient pays Y" with the discount taken off the patient's part only.
- **Teeth chart in the booking pop-up** shows each patient's old work, work going on now (animated) and
  planned work, exactly like the Dentist app, plus the dentist's planned or booked jobs as one-tap picks.
- **Claims + finished month:** "Companies still owe us X", this month and last month per insurer
  (Draft / Sent / Paid / Partly paid / **Sheet ready**); tap for the claim lines; **Finish the month** locks it
  and makes the company sheet (Excel); then Mark as sent.
- The page has three tabs: **Scan a card · Approvals · Claims**.

### 5.12 Me

- Clock in / out and my month (as the Dentist app).
- Arrange pages.
- Phone alerts per group.
- Animations on/off.
- Language, clinic, sign out.

## 6. Phone alerts

Each group can be switched off in Me:

1. **Patients + bookings:** checked in, waiting too long, online/bot booking made, booking moved or
   cancelled, no-show.
2. **WhatsApp:** new message, new ad lead, chat handed over from the bot.
3. **Dentist + lab:** dentist asks the desk, lab order waiting, change request, case back or late, discount
   needs approval.
4. **Calls + money:** call due, recall list ready, payment owed at checkout, insurance approval back.
5. **Dentist calling you to the room:** loud, its own sound. **The Dentist app gets a "Call the desk"
   button** for this (moved forward from the Dentist app's later list).

## 7. Animations

Each one can be switched off in Me, and "follow my phone" reduce-motion is respected:
- live waiting room (9 scenes, walk in / walk out);
- booking pop-up motion;
- money moments;
- Now strip life (cards slide in with a soft sound; the dentist-calling card shakes and glows).

## 8. Look

Same family as the Dentist app:
- light sticky header;
- yellow fill only on the main button;
- Montserrat + IBM Plex Sans + IBM Plex Sans Arabic;
- 12-hour clock;
- Arabic right-to-left with Western digits.

## 9. Website changes this needs

- **Treatment plans v2 on the website first** (many plans per patient, options, Start/booking charges once,
  one tooth chart fed by diagnosis + clinical notes + all plans) — the desk Plan tab sits on it.
- Server routes for the desk plan actions: start a treatment, remove with reason, change dentist, give a
  visit to another dentist.
- Close the day (drawer count, difference + reason, owner summary, lock the day, owner-only reopen).
- Recalls list rules and the recall call outcomes.
- Bot pause per chat when the desk replies.
- Lab case steps (Sent / At the lab / Back / Fitted) if the website lacks any of them.
- "Dentist calling the desk" alert (and the Dentist app button).
- Server routes for every desk write the website still does from the browser.

## 10. Next steps

1. ~~Clickable animated prototype~~ — done, approved 2026-12-09.
2. Build plan: **Desk website parts first** (owner's pick 2026-12-09), then the app;
   each part in its own worktree from origin/main, checked read-only against live clinics before any push.
