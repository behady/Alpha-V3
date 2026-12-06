# Ortho module — the owner's 40 answers (2026-12-06)

Plain summary of what the owner said. This is not the design yet.

## The problem today (from reading the code)
- Adding a braces case writes ONE charge for the whole price on the day it is added.
- That charge counts in full as "owes us" (Outstanding Balances, Recover Payments, Sara), as "Work" on the daily sheet, and as "Charged" in the monthly reports.
- The dentist's share is already worked out only from money received, so it is not inflated.
- There is an old `/ortho` page (AI x-ray analysis + visit notes, `ortho_cases`). It never touches money.
- There are no instalment plans and no repeating bookings anywhere in the app today.

## What counts as ortho
1. Fixed braces, clear aligners, removable/functional appliances, retainers.
2. Some clinics use a visiting orthodontist, some have a full-time one.

## Price and instalments
3. Every case: a down payment, then instalments over a period the dentist/clinic sets per case.
4. The agreed total is fixed once agreed.
7. Instalments are equal monthly amounts, split automatically (total, down payment, number of months).
17. Each instalment is due on a fixed calendar date every month, whether the patient comes or not.
5 + 8. Paying extra: the extra is taken off the LAST instalment first, then the one before it, and so on. The plan gets shorter.
25. The instalment covers the visits. No extra visit fee.
24. When starting a case, staff can change the total and the number of months (the list gives the starting numbers).

## Money in the clinic's numbers
5. "Work done" each month = only what falls due that month (down payment in the first month, then each instalment).
6. Ortho patients NEVER appear on the main "owes us" list. Ortho has its own late list.
27. The clinic's main totals show only ortho money collected, plus this month's instalment if it is past its due date and unpaid. Everything else about ortho money lives on a NEW ortho finance page.
36. Ortho is cash only. No insurance.

## Dentist pay
9 + 13. Some clinics pay by percentage, some by a fixed amount (the clinic's choice applies to all services):
   - Percentage: a % of each payment the patient makes.
   - Fixed: one fixed amount from the down payment, then a fixed amount from each paid follow-up instalment.
10. Each dentist has their own ortho rate, separate from their rate on normal treatments.
11. The lab cost is always taken off first, before the dentist's share. (Materials: some clinics use their own, some rely on the orthodontist and give a higher rate.)
12. The clinic collects all money and pays the orthodontist their share.
35. Case moved to another orthodontist: the old one keeps their share of what was already paid; the new one earns from future payments.
- **Hard rule from the owner: old data must not change.**

## Booking
14. Visits every 3–4 weeks. The dentist or the team can move the next date. The instalment still falls in its month.
15. At the end of each visit, one tap books the next visit only.
16. Visiting orthodontists have set days. Ortho booking should only offer their days.

## The case, the plan and the screens
18. Stages: records (photos, x-rays, impressions), bonding/fitting, adjustment visits/aligner stages, debond + retainer.
19. Aligners: track tray numbers ("trays 5–8 given", current tray).
20. Delete the old `/ortho` page completely. Build an Ortho TAB inside the patient's file.
21. Move the AI x-ray (ceph) analysis into that new tab.
22. Ortho price list holds: whole-case packages, single extras (broken bracket, retainer, lost aligner…) and a follow-up visit fee.
23. Only owner/admin edit the ortho price list. A dentist may change a price from the add-service screen, and the change is recorded in the activity log.
28. Orthodontist's own view: today's ortho patients + stage, my active cases, which of my patients are late, the plan, notes from past visits and upcoming visits. The patient card gets an "Add ortho" button next to the normal "Add service" button (orthodontists also do fillings etc.). He did NOT tick "my earnings" for the dentist home.

## Reports
26. All four: ortho money due vs collected this month (and total still to come); late instalments list; cases started/active/finished/stopped per month and per orthodontist; orthodontist earnings.

## Alerts
29. Late instalment → reception/admin get an in-app alert.
30. WhatsApp reminder before the due date: a per-clinic switch.
31. Patient misses this month's visit: after 24 hours they count as late; reception gets an alert and the patient gets a WhatsApp asking to rebook.
32. One late instalment is enough to flag the case.

## Stopping, old patients, rollout
33. Old ortho records stay untouched. Staff can start a new ortho case for an old patient with an "already paid so far" opening figure.
34 + 38. A stopped case is decided case by case. Admin choices: keep due-but-unpaid as owed, write off the rest, refund part of what was paid (through the normal refund), or charge a final amount for work done.
37. Ortho is a per-clinic add-on switch, OFF by default.
39. Ortho receipt shows: paid today, total paid, remaining, next due date.
40. Build first: the money part (case + instalments + true finance numbers). Dentist view, reports and AI move follow.

## Points to confirm during design
- Q17 vs Q31: the due date is a fixed calendar date, but a missed visit also makes the patient "late". Working reading: the instalment is late after its due date; a missed visit is a separate alert (rebook) that also flags the case.
- Q8 vs Q5: both say extra money shortens the plan from the end. Working reading: it is taken off the last instalments.
- Fixed-pay dentists (Q13) are paid only from instalments that are actually paid, not ones that fall due.
