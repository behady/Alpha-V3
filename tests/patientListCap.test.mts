/**
 * A screen that lets someone look a patient up must read the WHOLE patient list.
 *
 * Every lookup list used to stop at 2,500 files, in name order. DENT INN passed that in Dec 2026:
 * 215 patients could no longer be found by name or by phone, on the Patients page or in the booking
 * picker. A husband and wife on one number showed as the husband alone, because her name sorted
 * past the cut. A cap on a lookup list does not fail, it silently hides people.
 *
 * Source assertions. Run: npx tsx tests/patientListCap.test.mts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.log(`not ok - ${name}`);
    console.error(error);
  }
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${entry}`;
    if (statSync(join(ROOT, rel)).isDirectory()) sourceFiles(rel, out);
    else if (/\.tsx?$/.test(entry)) out.push(rel);
  }
  return out;
}

test("no screen reads the patient list with a cap in the hundreds or thousands", () => {
  const capped: string[] = [];
  for (const file of sourceFiles("src")) {
    read(file)
      .split("\n")
      .forEach((line, i) => {
        if (line.includes('getClinicCollection("patients")') && /\blimit\(\d{3,}\)/.test(line)) capped.push(`${file}:${i + 1}`);
      });
  }
  assert.deepEqual(capped, []);
});

test("the Patients page search reads every patient", () => {
  const s = read("src/app/(dashboard)/patients/page.tsx");
  const from = s.indexOf("if (rawSearch) {");
  assert.ok(from >= 0, "search branch not found");
  const to = s.indexOf("return;\n      }\n", from);
  assert.ok(to > from, "end of the search branch not found");
  const search = s.slice(from, to);
  assert.ok(search.includes("loadPatients()"), "the search must use the shared whole list");
  assert.ok(!search.includes("limit(") && !search.includes("getDocs("), "the search must not make its own read");
});

test("the shared patient list has no cap", () => {
  const s = read("src/lib/patientList.ts");
  assert.ok(s.includes('query(getClinicCollection("patients"), orderBy("name"))'));
  assert.ok(!s.includes("limit("));
});

test("no other screen downloads the whole patient list for itself", () => {
  // Reports counts every file, including any without a name, once per opening.
  const allowed = ["src/lib/patientList.ts", "src/app/(dashboard)/reports/page.tsx"];
  const own = sourceFiles("src").filter((f) => {
    if (allowed.includes(f)) return false;
    return /(getDocs|onSnapshot)\(\s*(getClinicCollection\("patients"\)|query\(getClinicCollection\("patients"\), orderBy\("name"(, "asc")?\)\))/.test(read(f));
  });
  assert.deepEqual(own, []);
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
