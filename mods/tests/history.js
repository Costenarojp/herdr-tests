// The last runs of a project and the tests that flip between passing and
// failing. Pure, so `npm test` checks it; the view keeps both in localStorage.

export const MAX_RUNS = 20;
export const MAX_MARKS = 10;
export const MAX_TRACKED = 500;

export const testId = (t) => `${t.group}\u0000${t.name}`;

// A run is added at the front: {at, scope, counts, time, exit}.
// `marks` keeps, per test that has ever failed here, its last outcomes as a
// string, newest last: "P" passed, "F" failed or error. Tests that never failed
// are not tracked, which keeps the store small on large suites.
export function recordRun(state, report, meta) {
  const runs = [{ at: meta.at, scope: meta.scope, exit: meta.exit ?? null, counts: report.counts, time: report.time }, ...(state?.runs ?? [])].slice(0, MAX_RUNS);
  const marks = { ...(state?.marks ?? {}) };
  for (const t of report.tests) {
    if (t.status === "skipped") continue;
    const failed = t.status === "failed" || t.status === "error";
    const id = testId(t);
    if (!failed && !(id in marks)) continue;
    marks[id] = ((marks[id] ?? "") + (failed ? "F" : "P")).slice(-MAX_MARKS);
  }
  // The longest-tracked entries go first when there are too many.
  const ids = Object.keys(marks);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_TRACKED))) delete marks[id];
  return { runs, marks };
}

// Flaky: in its last outcomes it both passed and failed, and changed more
// than once (a test fixed for good, "FFFP", is not flaky).
export function isFlaky(marks) {
  if (!marks || !marks.includes("P") || !marks.includes("F")) return false;
  let changes = 0;
  for (let i = 1; i < marks.length; i++) if (marks[i] !== marks[i - 1]) changes++;
  return changes >= 2;
}

export function flakyTests(state) {
  return Object.entries(state?.marks ?? {})
    .filter(([, m]) => isFlaky(m))
    .map(([id, marks]) => {
      const [group, name] = id.split("\u0000");
      return { group, name, marks };
    });
}
