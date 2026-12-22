# Alpha Dental Desk — reception phone app build roadmap (Android)

Date: 2026-12-18 · Spec: `docs/superpowers/specs/2026-12-09-desk-app-design.md` · Prototype (approved
2026-12-09): https://claude.ai/artifact/7zmnYfh4hZHZTA1t72TmLL, saved as
`apps/staff/design/desk-prototype/*.dc.html` · Website parts: `2026-12-09-desk-website-parts.md`
(1–4 live, 5–7 not built).

The owner asked on 2026-12-18 to start building the Android app. Same way of working as the Dentist
app (`2026-12-16-dentist-app-roadmap.md`): look exactly like the prototype, Android first, an APK
per part built on GitHub, checked in a browser against the emulators before the phone.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Where | `apps/staff`, the Dentist app's project, `APP_VARIANT=desk` | Owner: one project, two store apps. Sign-in, data layer, look, tests shared |
| Screens | Desk routes in `src/app-desk` (expo-router `root` option), desk code in `src/desk` and `src/logic/desk` | The two apps never mix pages; the dentist app's files are left alone |
| App id | `com.alphadental.desk`, name "Alpha Dental Desk", phones and tablets | Spec §2 |
| Who enters | Receptionist and Admin (spec §3) **and the Owner**, no Team row needed | The owner must be able to try it on his own phone. Dentists see "This app is for the desk" |
| Reads | Live listeners, the same queries as the Dentist app and the website | Spec §2 |
| Writes | Only through website routes | Spec §2. New routes are live data writes: the owner says yes before they go live |
| APK | `.github/workflows/desk-apk.yml`, same key as the Dentist app | Needs the Firebase Android app `com.alphadental.desk` first (owner's yes) |

## Parts

| Part | What the desk can do after it | Website work it needs |
|---|---|---|
| **1. Foundation + To-do (look only)** — built 2026-12-18 | Sign in, desk gate, clinic choice, the scrolling page bar (pages by permission; unbuilt ones say "coming soon"), To-do: date and progress, "Now" strip (patients waiting 15+ min), the waiting room drawn still, the timeline (in the clinic now, the Now line, bookings and the desk's notes), "Earlier today"; Me: language, clinic, sign out | none |
| **2. To-do, acting** — built 2026-12-18 | Arrived (from an hour before the booking) or Mark confirmed, Call (the phone's dialer), "Call now" on a call note then Booked / Call later / No answer / Done (later and no answer move it to tomorrow), Done on a reminder | `/api/appointments/status` also takes "Checked In" (writes what the dashboards write: check-in time, neutral mood, attendance row) and "Confirmed"; notes through `/api/call-reminders` |
| **3. Calendar + booking pop-up (Appointment tab)** — built 2026-12-18 | Week strip, dentists with counts, the hour grid (one dentist on a phone, swipe for the next; all side by side on a tablet), red Now line, tap a free half-hour or Book; hold and drag a booking, "Move X?" with Tell on WhatsApp; the pop-up's Appointment tab: patient search or a new patient (name + mobile), dentist, day, length, time (taken = red), reason, new/old, new work/follow-up, Status (Confirmed, Arrived, No-show, Cancelled), visit note | New `/api/appointments/book` (create / edit / cancel / no-show; saveBooking's shape, history row, owner alerts, patient WhatsApp through the clinic's own gates, a move waits for the clinic's delayed "moved" message); Confirmed / Arrived through `/api/appointments/status` |
| **4. Booking pop-up: Service, Payment, History** — built 2026-12-18 | Service: this visit's charges, "+ Add a treatment" opens the Dentist app's teeth chart for the visit's dentist (needs "clinical.edit"). Payment: Owed · Paid · Total (the patient file header's), tick what it is for, Cash / Card / InstaPay, amount (never more than the patient owes in all), one payment split oldest first under one receipt, then Print or Send on WhatsApp; Me → Settings "Send receipts on WhatsApp by themselves" (off). History: bookings and payments, newest first | None new: `/api/finance/ledger` create-payment, `/api/finance/receipts`, `/api/whatsapp/send-patient-message` kind "receipt", `/api/clinical/procedures` (already live) |
| **5. Patients** — built 2026-12-18 | Search by name, phone (any part) or file number; chips All / Today / Owes money (only with "access.finance") / Insurance / New this week; tags per row; the patient card: medical alert, mobile with Call and WhatsApp (wa.me), next visit, balance, insurers, last three visits, then Book (the booking pop-up with the patient picked), Take payment and History (the pop-up's own tabs); New patient: name, mobile (warns when the number is on a file, "Shared number, save anyway"), gender, birth year, how they heard, insurer + card number, "Gets file PT-n" | New `/api/patients/create` ("patients.add"; the website form's fields and file counter, the mobile with its code, phone index, one history row, repeat-safe key, duplicate-number 409). "Who owes" reads the live `/api/finance/dues-followup`. The booking route's new patient now stores the mobile with its code too |
| **6. Money** — built 2026-12-18 | Cash in the drawer; Close the day (type the total or count the notes, should-be vs counted, a reason when they differ, locked after; only when the clinic switched it on and with "finance.add"); Today: Card / InstaPay / Cash in / Spent and every payment (one line a receipt) and expense; Who owes, biggest first: Call, a WhatsApp reminder from the phone (words can be changed), Take payment (the Payment tab); Expenses: spent today, Add expense (Supplies, Lab, Cleaning, Transport, Maintenance, Other; from the drawer or by card) | None new: `/api/finance/day-close` status + close, `/api/finance/ledger` create-entry, `/api/finance/dues-followup` (all live) |
| **7. Chats** — built 2026-12-18 | The clinic's WhatsApp as the website shows it: All / Unread / Needs you / Mine, search by name or number (0100… finds +20100…); a thread with the patient's, the bot's and the desk's lines, day breaks and ticks; send words, a photo or a ready answer (`{name}` filled); the bot's on/off switch; Call, Open patient, Book; on the official line after 24 hours only the ready follow-up goes; opening reads the chat and the first reply claims it | None new: `/api/whatsapp/reply` and `/api/whatsapp/bot-switch` (live) |
| **8. Calls & reminders + Recalls** — built 2026-12-18 | Calls: this person's and their role's follow-up notes in the five groups (Today, Late, Upcoming, Done, I asked others) with the dentist app's note sheets; New reminder starts from a patient search. Recalls: Check-up due, Unfinished plan, Missed and not rebooked, Owes money (money people only); Call, WhatsApp from the phone, Book now (answers "Booked" when saved), No answer, Call later (in an hour / tomorrow / in a week), Not interested (reason chips) with Undo | None new: `/api/call-reminders`, `GET /api/recalls`, `/api/recalls/outcome` (all live) |
| **9a. Lab** — built 2026-12-18 | To send (the dentists' orders: pick a lab from Settings → Labs and the due date — the lab's usual turnaround filled in; the lab's agreed price for that work goes with it, as the website's case window does), At the lab (late first; Mark back at clinic, Back for try-in, Call the lab), Back (Book the fitting, Mark fitted, Back to the lab) | None new: `/api/lab/cases` update + advance (live) |
| **9b. Insurance (read only)** — built 2026-12-18 | Open approvals (newest first) and this month's finished ones, with the company, approval number, services, approved amount and the patient's share; a row opens the patient card (Book, Take payment). Reading a new approval from its paper (AI — needs the owner's yes before any AI call), taking the share and the month's sheet stay on the website; the page says so | None new: reads `insurance_claims` through the website's `parseClaim` |
| **10a. Phone alerts + "Call the desk"** — built 2026-12-18 | The desk app now gives the website its phone token (it never did), so the clinic's alerts reach the reception phone; a tap opens the right desk page (chats, calendar, lab, calls, money). The dentist app's home has a bell, "Call the desk": pick who, their phone rings (`/api/push/summon`), a full-screen card says "Dr … is calling you" until "I'm coming", and the dentist sees "… is coming ✓" | None new: `staff_summons` (any member may write, as the website's summon panel does) + `/api/push/summon` (live) |
| **10b. Movement + tablet layout** — built 2026-12-18 | The waiting room's people move (a newcomer slides in, the calm breathe, the dozer nods, the restless fidget; still when moving drawings are off). On a tablet every page but the Calendar keeps a 760-wide column in the middle. Not done: "Remind the dentist" on a long wait (the dentist app has no card for a call from the desk yet) | Look only |
| **11. Plan in the booking pop-up** — built 2026-12-18 | "Agreed work" in the booking pop-up, as the website's booking window has it: the patient's agreed plan jobs not booked yet, by plan visit, the next visit ticked; ticking sets the reason and (new booking) the length; saved as `planItems` on the booking. Booking never charges (owner, decision 6). A cancelled / no-show / passed booking lets its jobs go by itself | `/api/appointments/book` takes `planItems` on create and edit (lib/deskBooking) |

## Known gaps after part 9

- Insurance (9b) only lists approvals: scanning a paper, the share button and the month's sheet are on the website.
- The lab case window's other fields (price by hand, how it travels, printed order, remakes, change requests) stay on the website.

## Known gaps after part 8

- A reminder must be about a patient (the website's rule); a plain to-do like "order gloves" has no place yet.
- Recall WhatsApp goes from the desk's own phone; the clinic line's paid templates and "send to all" stay on the website.
- "Call later" offers three choices, not a full date picker.
- The recall list has no branch picker: it shows the person's whole clinic (or asks them to pick a branch on the website when they hold only some).

## Known gaps after part 7

- No voice notes from the phone yet, and no files other than photos (the website sends both).
- No "new chat" with a patient who never wrote; start it from the patient's card on the website.
- Archive, mute, tags and the chat note stay on the website.
- No push for a new WhatsApp message yet (part 10, Alerts).

## Known gaps after part 6

- An expense has no receipt photo from the phone yet (the website's receipt scan uses AI: owner's yes first).
- The six expense kinds are the desk's usual ones; the rest of the website's list stays on the website.
- The owes reminder goes from the desk phone's own WhatsApp, not the clinic's line (that comes with Chats, part 7).
- Reopening a closed day stays the Owner's, on the website.

## Known gaps after part 5

- "Scan the card" is not there: it reads the card with AI, which needs the owner's yes for test calls.
- No "Edit patient" yet; the website keeps it.
- The WhatsApp button opens WhatsApp on the phone itself; the clinic's own line comes with Chats (part 7).
- A birth year is stored as the file's `age` (the field the website shows when there is no birthday).

## Known gaps after part 4

- Plans are made by the dentist; the desk only books them.
- A payment is taken at the desk person's first branch rule: the website decides the branch from the treatment it settles.
- The receipt print is the app's own small slip, not the website's printed letterhead.

## Known gaps after part 3

- A desk person who belongs to several branches books into the first of them.
- Dragging changes the time only; another dentist or day is changed in the pop-up.
- A new patient gets a name and a mobile only; the full form and "Scan the card" come with Patients (part 5).
- Swiping between dentists is a finger gesture: in a desktop browser use the dentist chips.
- Not yet tried on a real phone.

## Known gaps after part 2

- In a web browser "Call" jumps the page to a `tel:` link (react-native-web). On the phone it opens the dialer. To test in a browser, use a patient with no number.
- "Booked" on a call closes the note; the booking itself is made in the Calendar (part 3).

## Known gaps after part 1

- Bookings of every branch show together (the Dentist app reads the day the same way). Branch scoping
  comes with the calendar part.
- No search button in the header yet (Patients part).
