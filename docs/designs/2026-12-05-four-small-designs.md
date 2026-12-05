# Four small designs for the owner's OK (2026-12-05)

Plain words, no code. Nothing here is built. Each one says what changes, what stays the same,
and what it costs. Answer each with yes / no / change.

---

## (a) Confirm cards on the WhatsApp staff line

**Today.** When a staff member asks Sara on the clinic's WhatsApp staff line to move, cancel,
mark arrived, take a payment or delete, the system already sends a preview and waits for
"yes" or "no". But for **booking a new appointment** (and a few other "create/change" requests)
Sara only describes what she will do in words and asks "ok?" — then writes it straight away.
In the app's own Sara chat, booking already goes through a proper card.

**Change.** Booking on the staff line uses the same card the app uses:
1. Staff writes: "book Mona tomorrow 5 pm with Dr Omar, filling".
2. Sara replies with one message: patient, date, time, dentist, branch, treatment, and any
   warning (the dentist is busy, the clinic is closed that day, the patient already has a visit).
3. Last line: "Reply *yes* to book or *no* to cancel." Nothing is written before the yes.
4. On yes: the appointment is saved and the patient gets the usual booking message (same as
   booking from the calendar). On no or no answer in 15 minutes: nothing happens.

**Stays the same.** Who may book (same permission as the calendar), the patient message,
every other staff-line answer. No change for patients writing to the clinic.

**Cost.** No extra AI cost (one fewer AI step, if anything). Touches the live staff line, so it is
tested on the demo clinic with sending blocked before it goes live.

---

## (b) "How much do we still owe Dr X after payouts?"

**Today.** The Team page already knows this: it lists every share the dentist earned, oldest
first, takes off every payout and deduction, and shows what is left. Sara cannot read that
page; she gives the dentist's share and says "open Team → payouts".

**Change.** Sara reads the same numbers the Team page shows and answers in one message:
- "Dr Omar: earned 18,400 since 1 Oct, paid 15,000, deducted 400 → **still owed 3,000**."
- Optional line: the oldest unpaid item ("oldest unpaid: Mona's crown, 12 Nov, 1,200").
- "Send me the list" gives the same PDF list the Team page prints.

**Who may ask.** Owners and Admins only (the Team page is theirs). A dentist asking about
himself gets only his own line — **your call: allow a dentist to ask about himself, yes or no?**

**Stays the same.** The Team page, payouts, Finance. Sara only reads.

**Cost.** One ready answer, about 1 cent per question like the other ready answers.

---

## (c) Expiry dates in the stock cupboard

**Today.** The cupboard knows how many boxes are in each drawer, not when they expire.

**Change (kept small, so the assistant keeps counting):**
1. **At delivery**, one optional "expires" box per item (month + year only). Many boxes carry a
   square barcode that already holds the expiry date; when the scanner reads one, the date fills
   itself.
2. The drawer shows the **nearest expiry** per item ("Composite A2 — expires 03/2027").
3. A new list on the Stock page: **"Expiring in the next 60 days"**, nearest first, with the drawer
   code.
4. Optional: the morning owner message adds one line "3 items expire this month" (only if the
   owner turns it on).

**Not in this round.** Counting by batch (which box expires first) — too many taps for the
weekly count. The weekly count stays exactly as it is.

**Stays the same.** Counts, deliveries, shopping list, money. Old deliveries simply have no date.

**Cost.** None (no AI).

---

## (d) "Add an insurance approval" — ask which insurer

**Today.** When someone asks Sara "how do I add an insurance approval?" without naming the
company, Sara shows the MetLife video, because it is the first one. AXA and NextCare work
differently and have their own videos.

**Change.** Sara answers with one short question and three buttons, no AI cost for the tap:
"Which company? [MetLife] [NextCare] [AXA]". Tapping one shows that company's video and steps.
- If only one of the three is used by the clinic (it has approvals from only one), Sara skips
  the question and shows that one.
- If the person named the company, no question (as today).
- On the WhatsApp staff line: the same question as text "Reply 1, 2 or 3".

**Stays the same.** The three videos and articles, who may see them.

**Cost.** Saves money: the tap does not call the AI.

---

## Two cost ideas (no change you would see)

1. **Shorter description of the reports tool.** Every question Sara gets carries a long list of
   all 30 reports (about 1,500 words). Shortening it to report names + one line each should cut
   about 10% off every Sara question. Needs a test battery on the demo clinic before and after,
   to prove the answers stay the same.
2. **Caching Sara's fixed instructions.** Sara's fixed part (~9,400 tokens) is sent again on
   every question. Both Google and Claude can keep it cached and charge about a quarter (Claude:
   a tenth) for the repeated part. Expected: roughly 30–50% cheaper per question on the fixed
   part. Needs one measured test (a few cents) — **asks before any Google test call**, per your
   standing rule.
