# Dentist phone app — part 9: speaking, the plan's last buttons, movement, the icon

**Goal:** finish the Android app so it looks and moves like the prototype: the speak button, the four
plan buttons left out of part 5, every animation with its switches, the notebook's look and sound,
the app icon, and the store page and privacy text.

**Roadmap:** `docs/superpowers/plans/2026-12-16-dentist-app-roadmap.md` (part 9). Android only; the
iPhone part is on hold at the owner's word. Publishing needs the owner's Google Play account.

**Rules that hold:** pure logic in `apps/staff/src/logic` with a test seen failing first; saves go
through the website's routes; no real AI or WhatsApp call in a local check; the old `android/` app
is not touched; Arabic text is Cairo.

## What was built

| Piece | Logic (pure) | Test | Screen |
| --- | --- | --- | --- |
| Speak button in four boxes | `logic/speak.ts` | `tests/staffApp/speak.test.mts` | `ui/SpeakButton.tsx`, `data/speech(.native).ts` |
| Copy / remove an option | `logic/plan.ts` (`copyOptionFields`, `removeOptionFields`) | `plan.test.mts` | `ui/file/PlanSheets.tsx` |
| Suggest with AI | `logic/plan.ts` (`aiLines`, `addOptionsFields`, `newPlanWith`) | `plan.test.mts` | `ui/file/PlanTab.tsx`, `data/planExtras.ts` |
| Send on WhatsApp | `logic/planSheet.ts`, `logic/plan.ts` (`sheetOf`, `sentFields`) | `planSheet.test.mts`, `plan.test.mts` | `data/pdf(.native).ts`, `data/planExtras.ts` |
| Plan progress ring | `logic/plan.ts` (`PlanRing`) | `plan.test.mts` | `ui/file/FileMotion.tsx` (`ProgressRing`) |
| Moving drawings + their switches | `logic/motion.ts`, `logic/toothArt.ts` (`Layer.m`) | `motion.test.mts` | `ui/Motion.tsx`, `ui/Scenes.tsx`, `ui/Tooth.tsx`, `ui/file/FileMotion.tsx`, `screens/Animations.tsx` |
| Notebook opening, ink, sound | — | browser check | `ui/file/Notebook.tsx`, `data/paper.ts`, `scripts/staff-app-paper-sounds.mjs` |
| Icons from the website's mark | — | looked at | `scripts/staff-app-icons.py`, `assets/images` |
| Store page, privacy draft | — | — | `apps/staff/store/google-play.md` |

## Checks

`npm run test:staff-app` (25 files), `npm run test:staff-shared`, `npx tsc --noEmit` in `apps/staff`
and at the root, `npx expo export --platform android`, `npx expo config --type introspect`, and the
browser against the emulators (English and Arabic). The speak button, the PDF and the sounds can only
be proven on a real phone from the APK.
