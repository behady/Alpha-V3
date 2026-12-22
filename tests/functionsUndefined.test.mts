/**
 * Nothing in functions/ may use a name that does not exist.
 *
 * functions/ has no typecheck or build, and `node --check` only reads the grammar. handoffSla.js
 * called a function nobody had written, and crashed every 15 minutes for three and a half months.
 *
 * Run: npx tsx tests/functionsUndefined.test.mts
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import globals from "globals";

const eslint = new ESLint({
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  overrideConfigFile: true,
  overrideConfig: [{ files: ["**/*.js"], languageOptions: { sourceType: "commonjs", globals: { ...globals.node } }, linterOptions: { reportUnusedDisableDirectives: "off" }, rules: { "no-undef": "error" } }],
});
const results = await eslint.lintFiles(["functions/*.js"]);
assert.ok(results.length > 10, "the functions were not found");
const bad = results.flatMap((r) => r.messages.filter((m) => m.ruleId === "no-undef" || m.fatal).map((m) => `${r.filePath}:${m.line} ${m.message}`));
assert.deepEqual(bad, []);
console.log(`ok - ${results.length} files, no undefined names`);
