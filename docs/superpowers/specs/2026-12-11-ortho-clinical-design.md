# Ortho module — Part 2: diagnosis, visit records, booking (design)

Date: 2026-12-11. Earlier documents: `2026-12-06-ortho-module-questions.md` (the owner's 40 answers), `2026-12-07-ortho-money-design.md` (Part 1, live).

## Why
Part 1 built only the money. The owner's review (2026-12-10): the dentist cannot see his work on each visit, reception does not know how to book an ortho visit, there is nowhere to write the diagnosis, and the Ortho tab must not be only about payments.

## The owner's answers for this part (2026-12-10)
1. Each visit: quick taps (what was done, upper/lower wire, tray numbers) plus a free note and optional photos.
2. Diagnosis: the full orthodontic sheet.
3. Booking: a visit type "Ortho visit" inside the normal booking pop-up; only orthodontists, only their days; its own colour on the calendar.
4. Emergency ortho visits: any clinic working day, but only with the patient's own orthodontist. They do not move the regular visit or the instalments.
5. Reception reads everything. Only dentists and owner/admin write.

## Hard rules
- Everything sits behind the existing switch `orthoPlans` (OFF for every clinic). Switch off: no new screen, no new choice in booking, the new server door answers "module off".
- No existing document is changed. New data goes into new collections. The two new appointment fields are optional and absent from every old appointment.
- The old Ortho page and its data (`ortho_cases`) are not touched, edited or deleted in this part.
- Part 1 money behaviour does not change.
- The `android/` folder is not touched.

## 1. The Ortho tab in the patient file
Shown when `orthoPlans` is on, to every staff member who can open the patient file (today it needs money access). Three sections, top to bottom:

### 1a. Diagnosis
One ortho file per patient, in fold-out groups. Nothing is required; the dentist saves whatever he filled.

| Group | Holds |
|---|---|
| Complaint and general | main complaint, dentition (primary/mixed/permanent), growth, oral hygiene, gums, jaw joint |
| Bite | molar class right/left, canine class right/left, overjet mm, overbite mm, crossbite, midline |
| Space | crowding/spacing upper and lower in mm, missing teeth, impacted teeth |
| Face and habits | profile, lips, habits |
| Ceph numbers | SNA, SNB, ANB, IMPA, and a free line for others |
| Problem list | free text |
| Treatment plan | free text, extraction or non-extraction (+ which teeth), appliance type (fixed, aligners, removable, functional, retainer), expected months |
| Records | photos and x-rays (same photo mechanism as treatment photos) |

The first four groups reuse the exam form that already exists on the old Ortho page (`OrthoFindingsForm`, type `OrthoClinicalFindings`). No second form is built.

The diagnosis can be written before any price is agreed: a consultation patient can have a diagnosis and no money case.

**Old ortho record:** if the patient has a record on the old Ortho page, it is shown read-only in a folded block "Old ortho record" (diagnosis text, ceph numbers, old visit lines). Nothing is copied or changed.

### 1b. Visits
- At the top: the case **stage** — Records → Fitting → Adjustments → Retention → Finished. The dentist changes it with one tap. For aligners, the current tray number is shown beside it.
- **"Record today's visit"** (dentists and owner/admin only) opens a short form:
  - What was done (tick any): records taken, separators, banding/bonding, wire change, wire adjustment, bracket repair/rebond, elastics given, power chain, stripping (IPR), trays given, debond, retainer fitted, retainer check, other.
  - Upper wire and lower wire (pick from a list of common sizes, or type).
  - Trays given: from – to (aligners only).
  - Emergency visit (tick) — set automatically when the appointment was booked as an emergency.
  - Note, next step, photos (up to 6).
- Below: one card per visit, newest first — date, dentist, the ticks as small tags, wires, trays, note, next step, photos. An emergency visit carries a red "Emergency" tag.
- A visit can be corrected by a dentist or owner/admin; the card shows who last changed it. Removing a visit is owner/admin only and is a soft removal (kept in the database).

### 1c. Money
The Part 1 instalment card, unchanged. Shown only to staff with money access, as today.

## 2. Booking an ortho visit
- The booking pop-up gets a choice **"Ortho visit"** (only when `orthoPlans` is on).
  - Patient has an active ortho case: the dentist is set to the case's orthodontist.
  - No case yet (first consultation): reception picks from the orthodontists only.
  - The date picker offers only that orthodontist's ortho days.
  - The treatment line is filled with "Ortho visit".
- **Emergency** tick (only on an ortho visit): opens every clinic working day; the dentist stays the patient's own orthodontist. Needs an existing case or diagnosis, so the app knows who the orthodontist is; otherwise reception picks one.
- The appointment stores two new optional fields: `visitType: "ortho"` and `orthoEmergency: true`. Nothing else about saving an appointment changes.
- Normal bookings, the WhatsApp assistant's bookings and public online booking are not changed.

### Orthodontists and their days (new Team setting)
Booking today knows only clinic hours; it has no per-dentist days. Team → the dentist's page, beside "Ortho pay", gets:
- **Does ortho** (tick) — this dentist appears in the ortho booking list.
- **Ortho days** — seven weekday ticks. None ticked = every clinic working day.

Who can change it: the same people who set Ortho pay (admin with ortho permission).

### Calendar and dashboard
An ortho appointment shows an **"Ortho"** tag in the ortho colour (the tint already used by the money card); an emergency shows a red **"Emergency"** tag. Status colours stay as they are.

## 3. One-tap next visit
After a visit is recorded, a **"Book next visit"** button opens the booking pop-up already filled: Ortho visit, same patient and orthodontist, the first ortho day on or after 28 days later, the same time if free. The dentist or reception can change the date, then confirms. Nothing is booked without the confirm tap.

## 4. Where the dentist opens it from
On the dentist's home and in chair mode, an ortho appointment gets an **"Ortho record"** button that opens the patient's Ortho tab on the Visits section.

## 5. Who can do what
| Action | Who |
|---|---|
| Read diagnosis, visits, stage | every staff member who can open the patient file |
| Write diagnosis, record/correct a visit, change stage | dentists, owner, admin |
| Remove a visit | owner, admin |
| Book an ortho visit / emergency | whoever can book appointments today |
| Set "Does ortho" and ortho days | admin with ortho permission |
| Money section | unchanged (money access) |

## 6. How it is stored (for the builders)
- `clinics/{id}/ortho_files/{patientId}` — the diagnosis: `findings` (`OrthoClinicalFindings`), `ceph` {sna, snb, anb, impa, other}, `problemList`, `plan`, `extraction` ("extraction" | "non_extraction" | ""), `extractionTeeth`, `appliance`, `expectedMonths`, `stage`, `currentTray`, `doctorId/doctorName` (the orthodontist, used when no money case exists), `photos[]`, audit fields.
- `clinics/{id}/ortho_visits/{visitId}` — one visit: `patientId`, `caseId?` (the money case when one is active), `appointmentId?`, `date`, `doctorId/doctorName`, `emergency`, `done[]` (ids from the fixed list), `wireUpper`, `wireLower`, `traysFrom`, `traysTo`, `note`, `nextStep`, `photos[]`, `removed?`, audit fields.
- Both collections: readable by clinic members; **browser writes denied**. All writes go through one new server door, `POST /api/ortho/clinical`, which checks the switch, the clinic, and that the caller is a dentist or owner/admin (a Firestore rule cannot tell a dentist from an assistant; the server can).
- Photos: the browser uploads to `clinics/{id}/ortho_visits/{visitId}/…` or `clinics/{id}/ortho_files/{patientId}/…`; the server door accepts a photo only if its path sits under that folder (same check as treatment photos).
- Staff: `doesOrtho: true`, `orthoDays: number[]` (0–6) on the staff document, written by the existing Team save.
- Appointment: optional `visitType`, `orthoEmergency`, written by the existing booking save.
- Pure helpers (no database) for: the ortho-day rule (which dates are offered, incl. emergency), the next-visit date, visit and diagnosis clean-up/validation. These carry the tests.

## 7. Not in this part
Moving the AI x-ray (ceph) reading into the tab; the ortho price list and extras (an emergency charge uses the normal "Add service" for now); missed-visit and late alerts; the orthodontist's own home list; reports; removing the old Ortho page.

## 8. Proof before any push
- Unit tests for the pure helpers; an emulator test for the server door (switch off, wrong role, wrong clinic, photo path, each action); rules tests that browsers cannot write the two collections.
- The full test set, as on every push.
- The live-data safety check: the same read-only comparison as Part 1 (money figures, patient-file summaries, message wording) must be identical before and after, and a count showing no clinic has the switch on.
- A browser check on the local test database, on a desktop and a phone screen, in Arabic and English: fill a diagnosis, record a visit with photos, book an ortho visit on an ortho day, book an emergency on another day, book the next visit.
