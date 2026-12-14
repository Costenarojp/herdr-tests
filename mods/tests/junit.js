// JUnit XML reports (PHPUnit, Pest, Vitest, node:test, pytest, ...) as plain data.
// No dependencies and no Herdr imports, so `npm test` runs it under Node too.

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

function attributes(source) {
  const attrs = {};
  for (const m of source.matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    attrs[m[1]] = decode(m[3] ?? m[4] ?? "");
  }
  return attrs;
}

// A small XML tree: {name, attrs, children, text}. Enough for JUnit reports,
// which have no namespaces or mixed content that matters.
export function parseXml(xml) {
  const root = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = token.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2] !== undefined) {
      const i = stack.map((e) => e.name).lastIndexOf(m[2]);
      if (i > 0) stack.length = i;
    } else if (m[3] !== undefined) {
      const el = { name: m[3], attrs: attributes(m[4] ?? ""), children: [], text: "" };
      top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  return root;
}

const RESULT_TAGS = { failure: "failed", error: "error", skipped: "skipped" };
const MAX_DETAILS = 20_000;
const GENERIC_CLASSNAMES = new Set(["", "test", "tests"]);

function number(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

function outcome(el) {
  for (const child of el.children) {
    const status = RESULT_TAGS[child.name];
    if (!status) continue;
    const details = child.text.trim();
    // node:test writes message="true" on skipped tests.
    const attr = child.attrs.message?.trim();
    const message = (attr && attr !== "true" ? attr : "") || details.split("\n").find((l) => l.trim())?.trim() || "";
    return {
      status,
      message,
      type: child.attrs.type ?? "",
      details: details.length > MAX_DETAILS ? details.slice(0, MAX_DETAILS) + "\n…" : details,
    };
  }
  return { status: "passed", message: "", type: "", details: "" };
}

// Every testcase, with the group it belongs to (its class, else its suite),
// plus failures reported on a suite itself (a file that failed to load).
export function parseJUnit(xml) {
  const tree = parseXml(String(xml ?? ""));
  const tests = [];
  const walk = (el, suites) => {
    for (const child of el.children) {
      if (child.name === "testsuites") walk(child, suites);
      else if (child.name === "testsuite") {
        walk(child, [...suites, child]);
        const own = child.children.find((c) => c.name === "failure" || c.name === "error");
        if (own) {
          tests.push({
            group: child.attrs.name || "Suite",
            name: "(suite failed to run)",
            file: child.attrs.file ?? "",
            line: 0,
            time: number(child.attrs.time),
            ...outcome(child),
          });
        }
      } else if (child.name === "testcase") {
        const suite = suites[suites.length - 1];
        const classname = child.attrs.classname ?? "";
        const group = child.attrs.class
          || (GENERIC_CLASSNAMES.has(classname.toLowerCase()) ? "" : classname)
          || suite?.attrs.name
          || "Tests";
        tests.push({
          group,
          name: child.attrs.name || "(unnamed)",
          file: child.attrs.file ?? suite?.attrs.file ?? "",
          line: parseInt(child.attrs.line, 10) || 0,
          time: number(child.attrs.time),
          ...outcome(child),
        });
      }
    }
  };
  walk(tree, []);
  if (!tests.length && !tree.children.some((c) => c.name === "testsuites" || c.name === "testsuite")) {
    throw new Error("Not a JUnit report: no <testsuites> or <testsuite> element");
  }
  // The outer suites' times include setup that no single test is charged for.
  const outer = tree.children.flatMap((c) => (c.name === "testsuites" ? c.children : [c])).filter((c) => c.name === "testsuite");
  return summarize(tests, outer.reduce((sum, s) => sum + number(s.attrs.time), 0));
}

export function summarize(tests, suiteTime = 0) {
  const counts = { total: tests.length, passed: 0, failed: 0, error: 0, skipped: 0 };
  let time = 0;
  const groups = new Map();
  for (const t of tests) {
    counts[t.status]++;
    time += t.time;
    if (!groups.has(t.group)) groups.set(t.group, { name: t.group, tests: [], counts: { total: 0, passed: 0, failed: 0, error: 0, skipped: 0 }, time: 0 });
    const g = groups.get(t.group);
    g.tests.push(t);
    g.counts.total++;
    g.counts[t.status]++;
    g.time += t.time;
  }
  return { tests, groups: [...groups.values()], counts, time: Math.max(time, suiteTime) };
}

export const isProblem = (t) => t.status === "failed" || t.status === "error";

// Places named in a failure's text, most useful first: "path:line" and
// "file:///path:line:col" forms, skipping vendored and runtime frames.
export function locations(text) {
  const found = [];
  const seen = new Set();
  // file:///C:/x keeps C:/x, file:///home/x keeps /home/x.
  const re = /(?:file:\/\/\/(?=[A-Za-z]:)|file:\/\/)?((?:[A-Za-z]:)?[^\s:()"'<>|*?]*[\\/][^\s:()"'<>|*?]+\.[A-Za-z0-9]+|[^\s:()"'<>|*?\\/]+\.[A-Za-z0-9]+):(\d+)/g;
  for (const m of String(text ?? "").matchAll(re)) {
    const file = m[1];
    if (/(^|[\\/])(vendor|node_modules)[\\/]|^node:|^internal[\\/]/.test(file)) continue;
    const key = `${file}:${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ file, line: parseInt(m[2], 10) });
  }
  return found;
}

// Where to look for a test: its own file:line, else the first frame in its
// failure that is inside the project (when a root is given).
export function testLocation(test, root = "") {
  const norm = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const inside = (file) => !root || !/^([A-Za-z]:)?[\\/]/.test(file) || norm(file).startsWith(norm(root) + "/");
  const frames = locations(`${test.details}\n${test.message}`).filter((l) => inside(l.file));
  if (test.file && test.line) {
    // A frame in the test's own file points at the failing line, not the test's first line.
    const own = frames.find((l) => norm(l.file) === norm(test.file));
    return own ?? { file: test.file, line: test.line };
  }
  if (test.file) return frames.find((l) => norm(l.file).endsWith(norm(test.file).split("/").pop())) ?? frames[0] ?? { file: test.file, line: 0 };
  return frames[0] ?? null;
}

// A run of one test or one group updates those tests in the last full result
// and keeps the rest (and the full run's time).
export function mergeResults(previous, partial) {
  const id = (t) => `${t.group}\u0000${t.name}`;
  const fresh = new Map(partial.tests.map((t) => [id(t), t]));
  const known = new Set(previous.tests.map(id));
  const tests = previous.tests.map((t) => fresh.get(id(t)) ?? t);
  for (const t of partial.tests) if (!known.has(id(t))) tests.push(t);
  return summarize(tests, previous.time);
}
