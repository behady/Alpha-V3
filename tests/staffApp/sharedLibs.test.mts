/**
 * The phone app (apps/staff) shares the website's logic by importing a few `src/lib` files directly.
 * That only works while those files are pure TypeScript: one `firebase/firestore`, `next/...` or
 * `window.` added to any of them (or to a file they import) and the app stops building, or worse,
 * bundles a second copy of a package. So the shared files are a LIST (apps/staff/shared-libs.json),
 * and this test walks everything the list reaches.
 *
 * It also holds the app to its own rule: an `@/…` import in the app must land inside that closure,
 * and apps/staff/src/logic stays free of React, React Native, Expo and Firebase so it can be tested
 * from here with tsx.
 *
 * No emulator, no network.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const APP = path.join(ROOT, "apps", "staff");
const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join("/");

function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const out: string[] = [];
  const patterns = [/\bfrom\s+["']([^"']+)["']/g, /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, /\bimport\s+["']([^"']+)["']/g, /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g];
  for (const re of patterns) for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}

/** `@/x` → src/x, relative → beside the importer; null for a package name. */
function resolveSpec(spec: string, fromFile: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  for (const tail of ["", ".ts", ".tsx", path.sep + "index.ts"]) {
    const p = base + tail;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return base; // named but missing: reported by the caller
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const listPath = path.join(APP, "shared-libs.json");
assert.ok(existsSync(listPath), "apps/staff/shared-libs.json is missing");
const allow = JSON.parse(readFileSync(listPath, "utf8")) as string[];
assert.ok(Array.isArray(allow) && allow.length > 0, "shared-libs.json must be a non-empty list");

const offenders: string[] = [];

// 1. every listed file exists, under src/lib or src/config. A plain .ts file that sits beside the
//    website's components (a screen's rules, no JSX) may be shared too, but only when it is LISTED by
//    name: it is then held to the same purity checks as the rest.
const LISTED_ELSEWHERE = /^src\/components\/.+\.ts$/;
for (const f of allow) {
  if (!/^src\/(lib|config)\/.+\.ts$/.test(f) && !LISTED_ELSEWHERE.test(f)) offenders.push(`${f}: only src/lib or src/config .ts files (or a listed src/components .ts file) may be shared`);
  else if (!existsSync(path.join(ROOT, f))) offenders.push(`${f}: listed but missing`);
}

// 2. the closure imports nothing but other pure files
const closure = new Set<string>();
const queue = allow.map((f) => path.join(ROOT, f)).filter((p) => existsSync(p));
while (queue.length) {
  const file = queue.pop()!;
  if (closure.has(file)) continue;
  closure.add(file);
  for (const spec of importsOf(file)) {
    const target = resolveSpec(spec, file);
    if (target === null) {
      offenders.push(`${rel(file)} imports the package "${spec}" — a shared file may import only @/lib, @/config or relative files`);
      continue;
    }
    if (!existsSync(target)) {
      offenders.push(`${rel(file)} imports "${spec}", which does not resolve to a file`);
      continue;
    }
    const r = rel(target);
    if (!/^src\/(lib|config)\//.test(r) && !allow.includes(r)) offenders.push(`${rel(file)} imports ${r} — outside src/lib and src/config`);
    else if (/\.tsx$/.test(r)) offenders.push(`${rel(file)} imports ${r} — a component, not logic`);
    else queue.push(target);
  }
}

// 3. no browser or server globals anywhere in the closure
const GLOBALS = [/\bwindow\./, /\bdocument\./, /\blocalStorage\b/, /\bsessionStorage\b/, /\bprocess\.env\b/, /\bnavigator\./];
for (const file of closure) {
  const text = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  for (const re of GLOBALS) if (re.test(text)) offenders.push(`${rel(file)} uses ${re.source} — not available on a phone`);
}

// 4. the app reaches the website only through the closure
const appFiles = walk(path.join(APP, "src"));
for (const file of appFiles) {
  for (const spec of importsOf(file)) {
    if (!spec.startsWith("@/")) continue;
    const target = resolveSpec(spec, file)!;
    if (!closure.has(target)) offenders.push(`${rel(file)} imports "${spec}", which is not in apps/staff/shared-libs.json (or reached from it)`);
  }
}

// 5. the app's logic folder stays pure
const BANNED = ["react", "react-native", "expo", "firebase", "@react-native", "@expo"];
for (const file of walk(path.join(APP, "src", "logic"))) {
  for (const spec of importsOf(file)) {
    if (spec.startsWith("@/") || spec.startsWith(".")) continue;
    if (BANNED.some((b) => spec === b || spec.startsWith(b + "/") || spec.startsWith(b + "-"))) {
      offenders.push(`${rel(file)} imports "${spec}" — apps/staff/src/logic must stay pure`);
    } else {
      offenders.push(`${rel(file)} imports the package "${spec}" — apps/staff/src/logic imports only @/lib, @/config and its own files`);
    }
  }
}

assert.deepEqual(offenders, [], "\n" + offenders.join("\n"));
console.log(`shared libs: ${allow.length} listed, ${closure.size} files in the closure, ${appFiles.length} app files checked — all pure`);
