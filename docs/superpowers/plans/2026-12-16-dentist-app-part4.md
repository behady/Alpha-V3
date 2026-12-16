# Dentist app part 4: the procedure note

**Goal:** a dentist records, edits and finishes a treatment from the phone, with pictures.

**Architecture:** the website's `/api/clinical/procedures` route already does the write (create,
update, photos); the phone sends it the same body the website does and never writes a note itself.
The price shown is a preview worked out with the website's own `computeProcedurePricing`; the
server recomputes. Pictures go to Storage under the clinic's folder, then are attached by the route
(a photo of the treatment) or filed in `patient_media` (an x-ray, a picture from the Photos tab).

**Spec:** `apps/staff/design/prototype/Procedure.dc.html`, roadmap part 4.

## Global constraints

- No website file changes. No new route.
- Teeth are sent as FDI; a jaw or the full mouth is its teeth (as the website's own tick does).
- Prices, discount and the total only for a dentist who may see patient money; without it the
  server prices from the price list, and an edit sends the stored price and discount back untouched.
- An edit keeps the note's own date, dentist and visit.
- A new save carries a request key, so "Try again" never records a treatment twice.

## Review focus

1. Edit of a discounted note must not drop its discount. 2. A retry after a lost answer must not
double-charge. 3. Over-limit discount: saved at full price + request, and the screen says so.
4. Picture upload fails after the note saved: the note stays, the screen says which part failed.
5. A dentist without money permission sees no price anywhere on this screen.

## Tasks

1. Shared pricing files + `logic/procedure.ts` (state, taps, view, request body) + test.
2. Catalogue hook (services, price lists, payers, discounts, own limit, most used) + seed + API emulator route.
3. Chart component shared with the Teeth tab (many teeth, child teeth, jaw ticks).
4. Procedure screen + route.
5. Pictures: picker, upload, attach; Photos tab "Take photo" / "X-ray photo".
6. Entry points: Today "Procedure notes", file footer, rows open the note.
7. Browser check EN + AR beside the prototype, differences, README, suites, commit.

## Left for later parts

Bridge roles and the Lab work card (part 6), plan jobs from a v2 plan and "Add to plan" from the
Plan tab (part 5), the speak button (part 9).
