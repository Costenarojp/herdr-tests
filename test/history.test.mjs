import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { recordRun, isFlaky, flakyTests, MAX_RUNS } from "../mods/tests/history.js";
import { summarize } from "../mods/tests/junit.js";

const run = (statuses) => summarize(Object.entries(statuses).map(([name, status]) => ({ group: "G", name, status, time: 0.1, file: "", line: 0, message: "", details: "", type: "" })));

describe("recordRun", () => {
  it("keeps the newest runs first, up to the limit", () => {
    let state = null;
    for (let i = 0; i < MAX_RUNS + 3; i++) state = recordRun(state, run({ a: "passed" }), { at: i, scope: "all tests", exit: 0 });
    assert.equal(state.runs.length, MAX_RUNS);
    assert.equal(state.runs[0].at, MAX_RUNS + 2);
    assert.deepEqual(state.runs[0].counts, { total: 1, passed: 1, failed: 0, error: 0, skipped: 0 });
  });

  it("tracks only tests that have failed, and their later outcomes", () => {
    let state = recordRun(null, run({ a: "passed", b: "failed" }), { at: 1, scope: "all tests" });
    assert.deepEqual(state.marks, { "G\u0000b": "F" });
    state = recordRun(state, run({ a: "passed", b: "passed", c: "skipped" }), { at: 2, scope: "all tests" });
    assert.deepEqual(state.marks, { "G\u0000b": "FP" });
  });

  it("counts errors as failures", () => {
    assert.deepEqual(recordRun(null, run({ e: "error" }), { at: 1 }).marks, { "G\u0000e": "F" });
  });
});

describe("flaky tests", () => {
  it("are the ones that went back and forth", () => {
    assert.equal(isFlaky("FPF"), true);
    assert.equal(isFlaky("PPFPP"), true);
    assert.equal(isFlaky("FFFP"), false);
    assert.equal(isFlaky("FFF"), false);
    assert.equal(isFlaky(""), false);
  });

  it("are listed with their outcomes", () => {
    let state = null;
    for (const s of ["failed", "passed", "failed"]) state = recordRun(state, run({ x: s, y: "failed" }), { at: 0 });
    assert.deepEqual(flakyTests(state), [{ group: "G", name: "x", marks: "FPF" }]);
  });
});
