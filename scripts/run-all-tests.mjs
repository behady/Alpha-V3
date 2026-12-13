#!/usr/bin/env node
// Runs EVERY test file under tests/ (any *.test.mts|ts|mjs|js, scenarios included), each in its
// own process with `tsx`, several at once, and prints a short report.
//
//   node scripts/run-all-tests.mjs                 run everything
//   node scripts/run-all-tests.mjs --only ledger   run files whose path contains "ledger"
//   node scripts/run-all-tests.mjs --list          print the files that would run, then stop
//   node scripts/run-all-tests.mjs --jobs 4        how many files at once (default: CPU count)
//   node scripts/run-all-tests.mjs --timeout 300   seconds per file before it is killed (default 180)
//   node scripts/run-all-tests.mjs --keep-data     do not clear the emulator's test projects first
//
// Many tests talk to the Firestore emulator. In CI the whole run sits inside
//   npx firebase-tools@13 emulators:exec --only firestore "npm run --silent test:all"
// which sets FIRESTORE_EMULATOR_HOST. Locally, start an emulator yourself and set
// FIRESTORE_EMULATOR_HOST before running, or those tests fail or hang until the timeout. The
// tests expect an empty emulator, so the runner first clears the projects they use (see
// clearEmulator); that only ever touches the emulator at FIRESTORE_EMULATOR_HOST.
//
// Exit code is 1 when a file fails or times out that is not on KNOWN_RED, when a KNOWN_RED file
// passes (so the list cannot rot), or when a listed file no longer exists.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TESTS_DIR = join(ROOT, "tests");
const IS_WIN = process.platform === "win32";

// Files that need emulators this run does not start (Auth, Storage, Functions). Skipped, counted.
const NEEDS_OTHER_EMULATORS = {
  "tests/migration.test.mts": "needs the Auth and Storage emulators",
  "tests/backupImport.test.mts": "needs the Auth and Storage emulators",
  "tests/storage.rules.test.mjs": "needs the Storage emulator",
  "tests/historyWatchEmulator.test.mts": "needs the Functions emulator (Firestore triggers)",
};

// Files that are run and reported, but whose failure does not fail the run. Each one must still
// fail: if it starts passing, the run fails until it is taken off this list.
const KNOWN_RED = {
  // Failing on main today; the product is what disagrees with the test.
  "tests/reportSuite.test.mts": "failing on main: receivables case, owner ruled the product stays as is",
  "tests/scenarios/payments.test.mts": "failing on main: case P08, owner ruled the product stays as is",
  "tests/mcp.test.mts": "failing on main since 99e23857: printed_receipts is held out of the member grant in firestore.rules but the AI connector has no write policy for it",
  // Stale tests: they pin something the product deliberately changed.
  "tests/callReminders.test.mts": "stale test: pins `reminder.patientId` in CallBookingHost; b4ecf9c1 renamed it `who.patientId` (same check)",
  "tests/reportDocuments.test.mts": "stale test: expects P&L net to subtract commissions; since 057c9fef they are a sub-line paid under Salary expenses",
  "tests/sales.test.mts": "stale test: expects a bare digit to mean the menu in AI mode; since d284e19c that needs menuShown",
  "tests/scheduleCard.test.mts": "stale test: pins `where(\"date\", \"==\", scheduleViewDate)`; 33f4ab60 made it a day/week range on the same date",
  "tests/staffReports.test.mts": "stale test: expects every alert off WhatsApp by default; callReminderDue, callRemindersMissed and dayClosed are catalogued on",
  "tests/translations.test.mjs": "stale test: superadmin page uses its own useSuperAdminText() dictionary, which the test does not recognise",
};

// Files that must not share the emulator with other files; run one at a time after the rest.
const SERIAL = {};

// ---------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { only: null, list: false, jobs: cpus().length || 2, timeoutSec: 180, keepData: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) die(`${a} needs a value`);
      return v;
    };
    if (a === "--only") opts.only = next();
    else if (a === "--list") opts.list = true;
    else if (a === "--keep-data") opts.keepData = true;
    else if (a === "--jobs") opts.jobs = Math.max(1, Number(next()) || 1);
    else if (a === "--timeout") opts.timeoutSec = Math.max(1, Number(next()) || 180);
    else if (a === "--help" || a === "-h") {
      console.log("usage: node scripts/run-all-tests.mjs [--only <substring>] [--list] [--jobs N] [--timeout SEC] [--keep-data]");
      process.exit(0);
    } else die(`unknown argument: ${a}`);
  }
  return opts;
}

function die(msg) {
  console.error(`run-all-tests: ${msg}`);
  process.exit(2);
}

function discover(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...discover(full));
    else if (/\.test\.(mts|ts|mjs|js)$/.test(name)) out.push(relative(ROOT, full).split(sep).join("/"));
  }
  return out;
}

// `npx tsx` costs a few seconds per call. Find tsx's CLI once and run it with node directly.
function findTsxCli() {
  const local = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  if (existsSync(local)) return local;
  // One command string (no args array): Windows needs a shell to find npx.cmd.
  const r = spawnSync('npx --yes -p tsx node -e "console.log(process.env.PATH)"', {
    cwd: ROOT,
    encoding: "utf8",
    shell: true,
  });
  if (r.status === 0) {
    for (const p of r.stdout.trim().split(IS_WIN ? ";" : ":")) {
      if (!/node_modules[\\/]\.bin$/.test(p)) continue;
      const cli = join(p, "..", "tsx", "dist", "cli.mjs");
      if (existsSync(cli)) return cli;
    }
  }
  return null; // fall back to `npx tsx` per file
}

function killTree(child) {
  if (!child.pid) return;
  try {
    if (IS_WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

// The emulator tests assume an empty emulator: run them twice against the same one and the
// leftovers of the first run break counts in the second ("2 !== 1"). CI always starts a fresh
// emulator; locally, clear every project the tests use before running. Only ever talks to
// FIRESTORE_EMULATOR_HOST (the /emulator/v1 endpoint does not exist on real Firestore).
async function clearEmulator(files) {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) return;
  const projects = new Set(files.map(projectFor));
  for (const f of files) {
    const text = readFileSync(join(ROOT, f), "utf8");
    for (const m of text.matchAll(/["'`](demo-[a-z0-9-]+)["'`]/g)) projects.add(m[1]);
  }
  let cleared = 0;
  await Promise.all(
    [...projects].flatMap((p) =>
      ["(default)", "default"].map(async (db) => {
        const url = `http://${host}/emulator/v1/projects/${p}/databases/${encodeURIComponent(db)}/documents`;
        const res = await fetch(url, { method: "DELETE" }).catch(() => null);
        if (res?.ok) cleared++;
      }),
    ),
  );
  if (cleared === 0) console.log(`note: could not clear the emulator at ${host}; is it running?`);
}

function projectFor(file) {
  return `demo-all-${slug(file)}`.slice(0, 30).replace(/-+$/, "");
}

function slug(file) {
  return file.replace(/^tests\//, "").replace(/\.test\.\w+$/, "").replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase();
}

function runOne(file, tsxCli, timeoutSec) {
  return new Promise((resolveRun) => {
    const started = Date.now();
    const env = {
      ...process.env,
      // Tests that honour GCLOUD_PROJECT get a project of their own on the shared emulator.
      // (emulators:exec would otherwise hand every file the real project id from .firebaserc.)
      GCLOUD_PROJECT: projectFor(file),
      NO_COLOR: "1",
      FORCE_COLOR: "0",
    };
    const spawnOpts = { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], detached: !IS_WIN, windowsHide: true };
    const child = tsxCli
      ? spawn(process.execPath, [tsxCli, file], spawnOpts)
      : spawn(`npx --yes tsx "${file}"`, { ...spawnOpts, shell: true });
    let output = "";
    const keep = (chunk) => {
      output += chunk;
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutSec * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      const seconds = (Date.now() - started) / 1000;
      const status = timedOut ? "timeout" : code === 0 ? "pass" : "fail";
      resolveRun({ file, status, code, seconds, output });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolveRun({ file, status: "fail", code: -1, seconds: 0, output: String(err) });
    });
  });
}

async function runPool(files, jobs, tsxCli, timeoutSec, onDone) {
  const queue = [...files];
  const results = [];
  const worker = async () => {
    while (queue.length) {
      const file = queue.shift();
      const r = await runOne(file, tsxCli, timeoutSec);
      results.push(r);
      onDone(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker));
  return results;
}

function tail(text, n = 15) {
  return text
    .replace(/\r/g, "")
    .trimEnd()
    .split("\n")
    .slice(-n)
    .map((l) => `      ${l}`)
    .join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const all = discover(TESTS_DIR).sort();

  let problems = 0;
  for (const [name, list] of [["NEEDS_OTHER_EMULATORS", NEEDS_OTHER_EMULATORS], ["KNOWN_RED", KNOWN_RED], ["SERIAL", SERIAL]]) {
    for (const f of Object.keys(list)) {
      if (!all.includes(f)) {
        console.log(`LISTED BUT MISSING  ${f} (in ${name}; take it off the list)`);
        problems++;
      }
    }
  }

  const picked = opts.only ? all.filter((f) => f.includes(opts.only)) : all;
  const skipped = picked.filter((f) => f in NEEDS_OTHER_EMULATORS);
  const toRun = picked.filter((f) => !(f in NEEDS_OTHER_EMULATORS));

  if (opts.list) {
    for (const f of picked) {
      const tag = f in NEEDS_OTHER_EMULATORS ? "  [skip]" : f in KNOWN_RED ? "  [known-red]" : f in SERIAL ? "  [serial]" : "";
      console.log(f + tag);
    }
    console.log(`${picked.length} files (${toRun.length} to run, ${skipped.length} skipped)`);
    process.exit(problems ? 1 : 0);
  }

  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log("note: FIRESTORE_EMULATOR_HOST is not set; tests that need the emulator will fail or time out.");
  }

  const started = Date.now();
  if (!opts.keepData) await clearEmulator(toRun);
  const tsxCli = findTsxCli();
  const report = (r) => {
    const red = r.file in KNOWN_RED;
    if (r.status === "pass" && !red) return;
    let label;
    if (r.status === "pass") label = "KNOWN-RED PASSED";
    else if (r.status === "timeout") label = red ? "TIMEOUT (known-red)" : "TIMEOUT";
    else label = red ? "FAIL (known-red)" : "FAIL";
    console.log(`${label}  ${r.file}  (${r.seconds.toFixed(1)}s)`);
    if (r.status === "pass") {
      console.log(`      this file is on KNOWN_RED but passed; take it off the list (${KNOWN_RED[r.file]})`);
    } else if (!red) {
      console.log(tail(r.output || "(no output)"));
    } else {
      console.log(`      ${KNOWN_RED[r.file]}`);
    }
  };

  const parallel = toRun.filter((f) => !(f in SERIAL));
  const serial = toRun.filter((f) => f in SERIAL);
  const results = [
    ...(await runPool(parallel, opts.jobs, tsxCli, opts.timeoutSec, report)),
    ...(await runPool(serial, 1, tsxCli, opts.timeoutSec, report)),
  ];

  let passed = 0, failed = 0, timedOut = 0, knownRed = 0;
  for (const r of results) {
    const red = r.file in KNOWN_RED;
    if (red) {
      knownRed++;
      if (r.status === "pass") problems++;
    } else if (r.status === "pass") passed++;
    else if (r.status === "timeout") timedOut++;
    else failed++;
  }
  const wall = ((Date.now() - started) / 1000).toFixed(0);
  console.log(
    `${passed} passed, ${failed} failed, ${timedOut} timed out, ${skipped.length} skipped, ${knownRed} known-red  (${wall}s, ${opts.jobs} at once)`,
  );
  process.exit(failed || timedOut || problems ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
