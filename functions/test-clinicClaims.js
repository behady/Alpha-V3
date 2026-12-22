const assert = require("node:assert/strict");
const { claimsFor, nextClaims, MAX_CLINICS } = require("./clinicClaimsCore");

assert.deepEqual(claimsFor(null), { clinics: [] });
assert.deepEqual(claimsFor({ clinicRoles: { B: "Admin", A: "Dentist" } }), { clinics: ["A", "B"] });
assert.deepEqual(claimsFor({ clinicRoles: { A: null } }), { clinics: [] });
assert.deepEqual(claimsFor({ isSuperAdmin: "true" }), { clinics: [], sa: true });
assert.deepEqual(claimsFor({ isSuperAdmin: false, clinicRoles: "junk" }), { clinics: [] });

assert.equal(nextClaims({ clinics: ["A"] }, { clinicRoles: { A: "Admin" } }), null, "no write when nothing changed");
assert.deepEqual(nextClaims(undefined, { clinicRoles: {} }), { clinics: [] }, "a person with no clinic is stamped too");
assert.deepEqual(nextClaims({ clinics: ["A"], sa: true }, null), { clinics: [] }, "removal takes both away");
assert.deepEqual(nextClaims({ other: 1, clinics: ["A"] }, { clinicRoles: { B: "Owner" } }), { other: 1, clinics: ["B"] });

const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [String(i).padStart(20, "x"), "Admin"]));
const big = claimsFor({ clinicRoles: many, isSuperAdmin: true });
assert.equal(big.clinics.length, MAX_CLINICS);
assert.ok(JSON.stringify(big).length < 1000, "fits Firebase's limit");
console.log("PASS clinic claims");
