// Tests for Herdr: runs the shown space's test suite, lists what passed and what
// failed, and sends a failure to the space's agent with one click.
//
// The suite runs in a herdr-core terminal (`hc run --bg`), so it keeps going if
// this view reloads, can take longer than exec's 10 minutes and can be stopped.
// The runner writes a JUnit report ({report} in runners.js); this view reads it
// when the terminal ends. Results are kept per project in localStorage.
//
// Props (all optional): { folder, machine } pins a project instead of following
// the shown space.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import * as fs from "fs/promises";
import {
  appHome, theme, settings, spaces, panes, agents, hc, run, notify, readTextFile, checking, nextCommand, props, window,
  watchFolder, setShared,
} from "herdr";
import { parseJUnit, summarize, mergeResults, testLocation, isProblem } from "./junit.js";
import { detectRunner, buildCommand, plainCommand, displayCommand, splitCommand, commandRunner, canRun, REPORT, RUNNERS } from "./runners.js";
import { watchedChanges } from "./watch.js";
import { recordRun, flakyTests, isFlaky, testId } from "./history.js";

const POLL_MS = 1000;
const TAIL_LINES = 8;
const LOG_LINES = 4000;
const KEPT_LOG_LINES = 400;
const PROMPT_DETAIL_LINES = 60;
const MAX_SENT_FAILURES = 10;
const DEFAULT_EDITOR = "code -g {file}:{line}";
const EXCERPT_BEFORE = 4;
const EXCERPT_AFTER = 3;
const WATCH_DEBOUNCE_MS = 1500;
// Tabs this mod may rename to show the last result: only ones still named as it named them.
const TAB_NAME = /^Tests( [✓✗▶].*)?$/;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const GLYPH = { passed: "✓", failed: "✗", error: "!", skipped: "⊘" };

// ---------- small helpers ----------

const slash = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const isAbsolute = (p) => /^([A-Za-z]:)?\//.test(slash(p));

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 8);
}

// A path inside the project, relative to it; others stay as they are.
function relative(file, folder) {
  const f = slash(file);
  const root = slash(folder);
  if (root && f.toLowerCase().startsWith(root.toLowerCase() + "/")) return f.slice(root.length + 1);
  return f;
}

function seconds(s) {
  if (s < 1) return `${Math.round(s * 1000)}ms`;
  if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

const lastLines = (text, n) => String(text ?? "").replace(/\s+$/, "").split(/\r?\n/).slice(-n);

// "Tests\Feature\OrderTest" → "OrderTest", with the namespace apart.
function splitGroup(name) {
  const m = /^(.*[\\.])([^\\.]+)$/.exec(name);
  return m && !/\//.test(name) ? { short: m[2], space: m[1].slice(0, -1) } : { short: name, space: "" };
}

function hcError(r) {
  try { return JSON.parse(r.stdout || r.stderr).error?.message ?? r.stderr; } catch { return (r.stderr || r.stdout || "").trim(); }
}

function store(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function load(key) {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}

// Where a space is now: its first terminal's live folder, else where it was made.
function placeOf(space) {
  const tabs = new Set((space.tabs ?? []).map((t) => t.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space.folder || "";
}

// Runs a program through herdr-core. On Windows `hc exec` doesn't try .cmd shims (code and
// other npm-installed tools): when the program isn't found, it tries <name>.cmd.
async function hcExec(argv) {
  const r = await hc(["exec", ...argv]);
  if (r.code !== 0 && window()?.platform === "windows" && /program not found/.test(r.stdout + r.stderr) && !/\.(cmd|exe|bat)$/i.test(argv[0])) {
    return hc(["exec", `${argv[0]}.cmd`, ...argv.slice(1)]);
  }
  return r;
}

// ---------- controls ----------

function button(id, text, action, { primary = false, danger = false, disabled = false } = {}) {
  const t = theme();
  const bg = primary ? t.solid : t.raised;
  const fg = primary ? t.solid_foreground : danger ? t.blocked : t.foreground;
  return h_flex().id(id).h(28).px(11).items_center().rounded(7).flex_none()
    .border_1().border_color(primary ? t.solid : t.input).bg(bg).text_color(fg).text_size(12.5)
    .when(disabled, (el) => el.opacity(0.45))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85))
      .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }))
    .child(text);
}

function chip(text, color) {
  return div().flex_none().text_size(12.5).font_semibold().text_color(color).child(text);
}

// ---------- the view ----------

export default class TestsView extends View {
  init(_props, cx) {
    this.projects = new Map(); // key → project
    this.selected = null;      // {key, index} of the shown test
    this.tab = "details";      // details | output
    this.problemsOnly = true;
    this.expanded = new Map(); // key → Set of open groups
    this.picking = false;      // the agent list is open
    this.excerpt = null;       // {file, line, lines: [{n, text}]} around the shown failure
    this.handle = cx.focus_handle();
    this.lastStatus = "";      // the tests.status shared value last published
    this.settingsOpen = false;
    this.size = { width: 900, height: 600 };
    this.search = InputState.new({ placeholder: "Filter tests" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.commandInput = InputState.new({ placeholder: `php artisan test --log-junit ${REPORT}` });
    this.commandInput.on("submit", (_e, cx) => this.saveCommand(cx));
    this.editorInput = InputState.new({ placeholder: DEFAULT_EDITOR });
    this.editorInput.set_value(localStorage.getItem("tests.editor") ?? "");
    this.editorInput.on("submit", (_e, cx) => this.saveEditor(cx));
    if (checking()) return;

    cx.timer.every(POLL_MS, (cx) => this.poll(cx));
    this.poll(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.handle.focus();
        else if (command === "run") this.start(cx, {});
        else if (command === "rerun-failed") this.rerunProblems(cx);
        else if (command === "toggle-watch") this.toggleWatch(cx);
        else if (command === "history") this.tab = this.tab === "history" ? "details" : "history";
        else if (command === "next-failure") this.stepProblem(cx, 1);
        else if (command === "prev-failure") this.stepProblem(cx, -1);
        cx.notify();
      }
    });
  }

  // ---------- which project ----------

  target() {
    const p = props() ?? {};
    if (p.folder) return { folder: slash(p.folder), machine: p.machine ?? null, name: slash(p.folder).split("/").pop() };
    const space = spaces().find((s) => s.active);
    if (!space) return null;
    const folder = slash(placeOf(space));
    return folder ? { folder, machine: space.machine ?? null, name: space.name, space: space.id } : null;
  }

  current() {
    const t = this.target();
    if (!t) return null;
    const key = `${t.machine ?? ""}|${t.folder.toLowerCase()}`;
    let p = this.projects.get(key);
    if (!p) {
      p = { key, id: hash(key), ...t, runner: null, detecting: false, detected: false, error: null, run: null, tail: [], log: "", saved: null };
      const saved = load(`tests.result.${p.id}`);
      if (saved?.tests) {
        p.saved = saved;
        p.result = summarize(saved.tests, saved.time ?? 0);
        p.log = saved.log ?? "";
      }
      const running = load(`tests.run.${p.id}`);
      if (running?.name) p.run = { ...running, adopted: true };
      p.history = load(`tests.history.${p.id}`) ?? { runs: [], marks: {} };
      p.watching = localStorage.getItem(`tests.watch.${p.id}`) === "1";
      this.projects.set(key, p);
    }
    p.name = t.name;
    p.space = t.space;
    return p;
  }

  read(p) {
    return (path) => readTextFile(`${p.folder}/${path}`, { on: p.machine ?? null }).catch(() => null);
  }

  async detect(p) {
    p.detecting = true;
    try {
      const typed = localStorage.getItem(`tests.command.${p.id}`);
      p.runner = typed ? commandRunner(typed) : await detectRunner(this.read(p));
      p.error = null;
    } catch (e) {
      p.runner = null;
      p.error = e.message ?? String(e);
    }
    p.detecting = false;
    p.detected = true;
  }

  // ---------- running ----------

  poll(cx) {
    const p = this.current();
    if (p && !p.detected && !p.detecting) cx.spawn(async (cx) => { await this.detect(p); cx.notify(); });
    for (const q of this.projects.values()) this.sync(q);
    if (p?.watching && !p.watchLoop && !p.machine) this.watch(cx, p);
    // Watch mode: a change settled and nothing is running: run again.
    for (const q of this.projects.values()) {
      if (q.watchDue && Date.now() >= q.watchDue && !q.run && !q.starting) {
        q.watchDue = 0;
        this.start(cx, this.problemScope(q), { project: q, quiet: true, watch: true });
      }
    }
    this.publish();
    for (const q of this.projects.values()) {
      if (!q.run || q.checking) continue;
      q.checking = true;
      cx.spawn(async (cx) => {
        try {
          // hc get by address: by name it finds live terminals only. Gone: it was removed.
          const r = await hc(["get", q.run.address ?? q.run.name, "--json"]);
          let term = null;
          try { term = r.code === 0 ? JSON.parse(r.stdout) : null; } catch {}
          if (!term || term.state !== "live") await this.finish(q, term);
          else if (q === this.current() && window()?.visible !== false) {
            const out = await hc(["read", term.address]);
            if (out.code === 0) q.tail = lastLines(out.stdout, TAIL_LINES);
          }
        } catch (e) {
          q.error = `Lost track of the run: ${e.message ?? e}`;
          q.run = null;
          store(`tests.run.${q.id}`, null);
        } finally {
          q.checking = false;
        }
        cx.notify();
      });
    }
  }

  reportPath(p, runId) {
    return p.machine ? `/tmp/herdr-tests-${p.id}-${runId}.xml` : `${slash(appHome())}/data/tests/reports/${p.id}-${runId}.xml`;
  }

  // scope: {} for all, {test}, {tests} or {group}. options.project runs another
  // project than the shown one; options.quiet hides "already running" (watch mode).
  start(cx, scope, { project, quiet = false, watch = false } = {}) {
    const p = project ?? this.current();
    if (!p || p.run || p.starting) return;
    p.starting = true;
    cx.spawn(async (cx) => {
      try {
        await this.detect(p);
        if (!p.runner) throw new Error(p.error ?? "No test runner found: set the command in ⚙");
        if (!canRun(p.runner, scope)) throw new Error(`${p.runner.name} cannot run only ${this.scopeLabel(scope)}: give .herdr/tests.json a "filter"`);
        const runId = Date.now().toString(36);
        const report = this.reportPath(p, runId);
        if (!p.machine) await fs.mkdir(`${slash(appHome())}/data/tests/reports`, { recursive: true });
        const argv = buildCommand(p.runner, report, scope);
        const name = `tests-${p.id}`;
        await hc(["rm", name]); // a finished run left behind; a live one stays and the run below fails
        const r = await hc([
          "run", "--bg", "--json", "--name", name, "--no-notify", "--no-parent", "--label", "herdr-tests=1",
          "--cwd", p.folder, ...(p.machine ? ["--on", p.machine] : []), "--", ...argv,
        ]);
        if (r.code !== 0) {
          const why = hcError(r);
          const busy = /unique|taken|exists/i.test(why);
          if (busy && quiet) return;
          throw new Error(busy ? "The tests are already running for this project" : why || "Could not start the tests");
        }
        const partial = Boolean(scope.test || scope.tests?.length || scope.group);
        p.run = { name, address: JSON.parse(r.stdout).address, report, argv, scope: this.scopeLabel(scope), partial, watch, startedAt: Date.now() };
        store(`tests.run.${p.id}`, p.run);
        p.tail = [];
        p.error = null;
      } catch (e) {
        p.error = e.message ?? String(e);
      } finally {
        p.starting = false;
      }
      cx.notify();
    });
  }

  scopeLabel({ test, tests, group } = {}) {
    if (tests?.length === 1) [test] = tests;
    if (test) return `${splitGroup(test.group).short} › ${test.name}`;
    if (tests?.length) return `${tests.length} failed tests`;
    if (group) return splitGroup(group).short;
    return "all tests";
  }

  // The failed tests when the runner can run just them, else everything.
  problemScope(p) {
    const tests = p?.result?.tests.filter(isProblem) ?? [];
    return tests.length && canRun(p.runner, { tests }) ? { tests } : {};
  }

  stop(p) {
    if (p?.run) hc(["kill", p.run.address ?? p.run.name]);
  }

  rerunProblems(cx) {
    this.start(cx, this.problemScope(this.current()));
  }

  // Shows a test: its details, and the lines around where it failed.
  select(cx, p, index) {
    this.selected = { key: p.key, index };
    this.tab = "details";
    this.picking = false;
    this.excerpt = null;
    const loc = this.location(p, p.result.tests[index]);
    if (!loc?.line) return;
    cx.spawn(async (cx) => {
      const text = await readTextFile(loc.file, { on: p.machine ?? null }).catch(() => null);
      if (text === null || this.selected?.index !== index) return;
      const all = text.split(/\r?\n/);
      const from = Math.max(1, loc.line - EXCERPT_BEFORE);
      const to = Math.min(all.length, loc.line + EXCERPT_AFTER);
      this.excerpt = { file: loc.file, line: loc.line, lines: all.slice(from - 1, to).map((text, i) => ({ n: from + i, text })) };
      cx.notify();
    });
  }

  // Keys, when the panel has the keyboard (clicking a test gives it; with
  // "focusable", pane.go too): ↑/↓ or k/j move through the listed tests,
  // Enter runs the selected one, r runs all, f runs the failed ones, w toggles
  // watch mode, h shows the history, s sends to the agent, o opens in the editor,
  // c copies, / filters, Esc clears the selection.
  key(e, cx) {
    if (e.modifiers?.control || e.modifiers?.alt || e.modifiers?.platform) return;
    const p = this.current();
    if (!p) return;
    const test = this.shownTest(p);
    const done = () => { cx.stop_propagation(); cx.notify(); };
    switch (e.key) {
      case "up": case "k": this.stepListed(cx, p, -1); return done();
      case "down": case "j": this.stepListed(cx, p, 1); return done();
      case "enter": if (test) this.start(cx, { test }); return done();
      case "r": this.start(cx, {}); return done();
      case "f": this.rerunProblems(cx); return done();
      case "w": this.toggleWatch(cx, p); return done();
      case "h": this.tab = this.tab === "history" ? "details" : "history"; return done();
      case "o": if (test) this.openInEditor(this.location(p, test)); return done();
      case "c": if (test) cx.write_to_clipboard(this.prompt(p, [test])); return done();
      case "/": this.search.focus(); return done();
      case "s": {
        const tests = test && isProblem(test) ? [test] : p.result?.tests.filter(isProblem) ?? [];
        const agentList = this.agentsFor(p);
        if (tests.length && agentList.length === 1) this.sendToAgent(p, tests, agentList[0]);
        else if (tests.length && agentList.length) this.picking = true;
        return done();
      }
      case "escape":
        if (!this.selected) return;
        this.selected = null;
        this.excerpt = null;
        return done();
    }
  }

  // Moves the selection through the tests the list shows (opening their group).
  stepListed(cx, p, step) {
    if (!p.result) return;
    const order = this.visibleGroups(p).flatMap((g) => g.shown);
    if (!order.length) return;
    const at = order.findIndex((x) => this.selected?.key === p.key && x.index === this.selected.index);
    const next = order[at < 0 ? (step > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, at + step))];
    this.expanded.get(p.key)?.add(next.test.group);
    this.select(cx, p, next.index);
  }

  // Selects the next (or previous) failed test, opening its group.
  stepProblem(cx, step) {
    const p = this.current();
    const order = p?.result?.groups.flatMap((g) => g.tests).filter(isProblem) ?? [];
    if (!order.length) return;
    const indexOf = new Map(p.result.tests.map((t, i) => [t, i]));
    const at = order.findIndex((t) => this.selected?.key === p.key && indexOf.get(t) === this.selected.index);
    const next = order[(at + step + order.length) % order.length] ?? order[0];
    this.expanded.get(p.key)?.add(next.group);
    this.select(cx, p, indexOf.get(next));
  }

  // The terminal ended: read its output and report, then remove it.
  async finish(p, term) {
    const run = p.run;
    // Another copy of the view may be finishing the same run: the one that still
    // finds it in localStorage owns it (copies share one thread, so this check
    // and the removal below run before any other copy can look).
    const stored = load(`tests.run.${p.id}`);
    if (stored?.name !== run.name || stored?.startedAt !== run.startedAt) {
      p.run = null;
      this.sync(p);
      return;
    }
    store(`tests.run.${p.id}`, null);
    const on = p.machine ?? null;
    const exit = term?.exit_code ?? null;
    let log = "";
    if (term) {
      const r = await hc(["read", term.address, "--lines", String(LOG_LINES)]);
      log = r.code === 0 ? r.stdout : "";
      await hc(["rm", term.address]);
    }
    let xml = null;
    if (run.report) {
      xml = await readTextFile(run.report, { on }).catch(() => null);
      if (!on) await fs.unlink(run.report).catch(() => {});
    }
    p.run = null;
    p.tail = [];
    p.log = log;

    const stopped = term?.signal || term?.reason === "killed";
    if (!xml) {
      p.error = stopped ? "Stopped." : term
        ? `The command ended${exit === null ? "" : ` with exit code ${exit}`} without writing a JUnit report. See Output.`
        : "The run ended while this view was closed; its report is gone. Run it again.";
      if (log) this.tab = "output";
      return;
    }
    try {
      const report = parseJUnit(xml);
      // A run of some tests or a group updates those tests in the last full result.
      const partial = run.partial ?? run.scope !== "all tests";
      const merged = partial && p.result ? mergeResults(p.result, report) : report;
      p.result = merged;
      p.error = null;
      p.saved = { finishedAt: Date.now(), exit, scope: run.scope, command: displayCommand(plainCommand(p.runner ?? { command: run.argv })) };
      store(`tests.result.${p.id}`, { ...p.saved, time: merged.time, tests: merged.tests.map(this.compact), log: lastLines(log, KEPT_LOG_LINES).join("\n") });
      p.history = recordRun(p.history, report, { at: p.saved.finishedAt, scope: run.scope, exit });
      // Watch mode ran the failed tests and they pass now: the whole suite once,
      // to catch what the change broke elsewhere.
      if (run.watch && partial && p.watching && !report.tests.some(isProblem)) p.watchDue = Date.now();
      store(`tests.history.${p.id}`, p.history);
      localStorage.setItem(`tests.stamp.${p.id}`, String(p.saved.finishedAt));
      this.notifyResult(p, report, run.scope);
      if (this.selected?.key === p.key) this.selected = null;
      this.tab = "details";
    } catch (e) {
      p.error = `Could not read the JUnit report: ${e.message}`;
    }
  }

  // Picks up what another copy of the view did: a run it started, a result it saved.
  sync(p) {
    if (!p.run && !p.starting) {
      const running = load(`tests.run.${p.id}`);
      if (running?.name) p.run = { ...running, adopted: true };
    }
    const stamp = Number(localStorage.getItem(`tests.stamp.${p.id}`) ?? 0);
    if (stamp > (p.saved?.finishedAt ?? 0)) {
      const saved = load(`tests.result.${p.id}`);
      if (saved?.tests) {
        p.saved = saved;
        p.result = summarize(saved.tests, saved.time ?? 0);
        p.log = saved.log ?? "";
        p.error = null;
      }
      p.history = load(`tests.history.${p.id}`) ?? p.history;
    }
  }

  // ---------- watch mode ----------

  toggleWatch(cx, p = this.current()) {
    if (!p || p.machine) return;
    p.watching = !p.watching;
    localStorage.setItem(`tests.watch.${p.id}`, p.watching ? "1" : "0");
    if (!p.watching) { p.watchHandle?.cancel(); p.watchDue = 0; }
    cx.notify();
  }

  // Waits on the project folder while watch mode is on; a change to a source
  // file (watch.js) schedules a run, and later changes push it back. The run is
  // the failed tests; once they pass, the whole suite (see finish).
  watch(cx, p) {
    p.watchLoop = true;
    cx.spawn(async (cx) => {
      try {
        while (p.watching) {
          p.watchHandle = watchFolder(p.folder);
          const paths = await p.watchHandle;
          if (!p.watching) break;
          if (watchedChanges(paths, p.folder).length) {
            p.watchDue = Date.now() + WATCH_DEBOUNCE_MS;
            cx.notify();
          }
        }
      } catch (e) {
        p.watching = false;
        p.error = `Watch mode stopped: ${e.message ?? e}`;
      } finally {
        p.watchLoop = false;
        p.watchHandle = null;
      }
      cx.notify();
    });
  }

  // ---------- status for the tab bar and other mods ----------

  status(p) {
    if (p.run || p.starting) return { text: "▶", running: true };
    const c = p.result?.counts;
    if (!c) return null;
    const bad = c.failed + c.error;
    return { text: bad ? `✗ ${bad}` : "✓", failed: bad, passed: c.passed, total: c.total };
  }

  // Shares each project's status (shared "tests.status", keyed by folder) and
  // puts it in the name of the Tests tabs of its space, when they still carry
  // the name this mod gives them.
  publish() {
    const all = {};
    for (const p of this.projects.values()) {
      const st = this.status(p);
      if (st) all[p.folder] = { machine: p.machine, ...st, at: p.saved?.finishedAt ?? null };
    }
    const json = JSON.stringify(all);
    if (json !== this.lastStatus) {
      this.lastStatus = json;
      setShared("tests.status", all);
    }
    const testTabs = new Set(panes().filter((pane) => pane.mod === "tests").map((pane) => pane.tab));
    for (const space of spaces()) {
      const key = `${space.machine ?? ""}|${slash(placeOf(space)).toLowerCase()}`;
      const st = this.projects.has(key) ? this.status(this.projects.get(key)) : null;
      for (const tab of space.tabs ?? []) {
        if (!testTabs.has(tab.id) || !TAB_NAME.test(tab.name)) continue;
        // A copy that has no status for that project leaves the name alone.
        if (st && tab.name !== `Tests ${st.text}`) run("tab.rename", { id: tab.id, name: `Tests ${st.text}` });
      }
    }
  }

  // Passing tests keep no details, to keep localStorage small.
  compact(t) {
    return isProblem(t) ? { ...t, details: t.details.slice(0, 8000) } : { ...t, details: "", message: t.status === "skipped" ? t.message : "" };
  }

  notifyResult(p, report, scope) {
    const c = report.counts;
    const bad = c.failed + c.error;
    notify({
      title: `Tests · ${p.name}`,
      body: bad ? `${bad} of ${c.total} failed (${scope})` : `All ${c.total} passed (${scope})`,
      level: bad ? "error" : "success",
      timeout: bad ? 6000 : 3000,
    });
  }

  // ---------- acting on a test ----------

  shownTest(p) {
    if (!p?.result || this.selected?.key !== p.key) return null;
    return p.result.tests[this.selected.index] ?? null;
  }

  location(p, test) {
    const loc = testLocation(test, p.folder);
    if (!loc) return null;
    const file = isAbsolute(loc.file) ? slash(loc.file) : `${p.folder}/${slash(loc.file)}`;
    return { file, line: loc.line, rel: relative(file, p.folder) };
  }

  prompt(p, tests) {
    const runner = p.runner;
    const one = (t) => {
      const loc = this.location(p, t);
      const where = loc ? ` (${loc.rel}${loc.line ? `:${loc.line}` : ""})` : "";
      const detail = (t.details || t.message).split(/\r?\n/).slice(0, PROMPT_DETAIL_LINES).join("\n");
      return `${t.status === "error" ? "Error in" : "Failed:"} ${splitGroup(t.group).short} › ${t.name}${where}\n${detail}`;
    };
    if (tests.length === 1) {
      const t = tests[0];
      const again = runner ? `\n\nFix the cause, then run just this test with: ${displayCommand(plainCommand(runner, { test: t }))}` : "";
      return `This test fails in ${p.name}.\n\n${one(t)}${again}`;
    }
    const shown = tests.slice(0, MAX_SENT_FAILURES);
    const more = tests.length > shown.length ? `\n\n(${tests.length - shown.length} more not shown.)` : "";
    const again = runner ? `\n\nFix them, then run the suite again with: ${displayCommand(plainCommand(runner))}` : "";
    return `${tests.length} tests fail in ${p.name}.\n\n${shown.map(one).join("\n\n")}${more}${again}`;
  }

  sendToAgent(p, tests, agent) {
    this.picking = false;
    hc(["send", agent.address, this.prompt(p, tests)]).then((r) => {
      if (r.code !== 0) notify({ title: "Tests", body: hcError(r) || "Could not send it.", level: "error" });
      else {
        notify({ title: "Tests", body: `Sent to ${agent.app ?? agent.title}`, level: "success", timeout: 2500 });
        run("agent.focus", { terminal: agent.address });
      }
    });
  }

  // The agents of this project's space first; all of them when it has none.
  agentsFor(p) {
    const all = agents();
    const mine = all.filter((a) => a.space === p.space);
    return mine.length ? mine : all;
  }

  openInEditor(loc) {
    if (!loc) return;
    const template = localStorage.getItem("tests.editor") || DEFAULT_EDITOR;
    const argv = splitCommand(template).map((a) => a.replace("{file}", loc.file).replace("{line}", String(loc.line || 1)));
    hcExec(argv).then((r) => {
      if (r.code === 0) return;
      // No editor command: open the file with the system's default app.
      // (process.platform is not "win32" inside Herdr: ask the window.)
      const platform = window()?.platform;
      if (platform === "windows") hc(["exec", "rundll32", "url.dll,FileProtocolHandler", loc.file.replace(/\//g, "\\")]);
      else hc(["exec", platform === "macos" ? "open" : "xdg-open", loc.file]);
    });
  }

  saveCommand(cx) {
    const p = this.current();
    if (!p) return;
    const text = this.commandInput.value().trim();
    try {
      if (text) commandRunner(text);
      if (text) localStorage.setItem(`tests.command.${p.id}`, text);
      else localStorage.removeItem(`tests.command.${p.id}`);
      p.error = null;
      p.detected = false;
      this.settingsOpen = false;
    } catch (e) {
      p.error = e.message;
    }
    cx.notify();
  }

  saveEditor(cx) {
    const text = this.editorInput.value().trim();
    if (text) localStorage.setItem("tests.editor", text);
    else localStorage.removeItem("tests.editor");
    this.settingsOpen = false;
    cx.notify();
  }

  // ---------- drawing ----------

  render() {
    const t = theme();
    const p = this.current();
    let root = v_flex().id("tests-root").size_full().min_h(0).bg(t.surface).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .on_size_change((size, cx) => { this.size = size; cx.notify(); });
    if (!p) {
      return root.child(this.header(null)).child(this.message("Open a space with a project folder to run its tests."));
    }
    root = root.child(this.header(p));
    if (this.settingsOpen) root = root.child(this.settings(p));
    if (p.run) root = root.child(this.running(p));
    else if (p.error) root = root.child(this.banner(p.error, t.blocked));
    if (!p.result) {
      if (!p.detected || p.detecting) return root.child(this.message("Looking for the tests…"));
      if (!p.runner) return root.child(this.setup(p));
      if (!p.run) return root.child(this.message(`Press Run to run ${displayCommand(plainCommand(p.runner))}`, "ctrl-alt-r runs the tests of the shown space."));
      return root.child(this.output(p));
    }
    const wide = this.size.width >= 760;
    const list = this.list(p);
    const side = this.side(p);
    const body = wide
      ? h_flex().flex_1().min_h(0).items_start().child(list.h_full().w(Math.max(320, Math.floor(this.size.width * 0.42))).flex_none()).child(side.h_full().flex_1().min_w(0).border_l(1).border_color(t.border))
      : v_flex().flex_1().min_h(0).child(list.flex_1().min_h(0)).child(side.h(Math.floor(this.size.height * 0.45)).flex_none().border_t(1).border_color(t.border));
    return root.child(body);
  }

  header(p) {
    const t = theme();
    let bar = h_flex().h(44).px(12).gap(10).items_center().flex_none().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().text_size(14).font_semibold().child("Tests"))
      .child(div().min_w(0).flex_1().truncate().text_size(12.5).text_color(t.dim).child(p ? `${p.name} · ${p.folder}` : ""));
    if (!p) return bar;
    const c = p.result?.counts;
    if (c) {
      bar = bar.child(chip(`${GLYPH.passed} ${c.passed}`, t.done));
      if (c.failed + c.error) bar = bar.child(chip(`${GLYPH.failed} ${c.failed + c.error}`, t.blocked));
      if (c.skipped) bar = bar.child(chip(`${GLYPH.skipped} ${c.skipped}`, t.dim));
      bar = bar.child(div().flex_none().text_size(12).text_color(t.dim).child(`${seconds(p.result.time)}${p.saved ? ` · ${ago(p.saved.finishedAt)}` : ""}`));
    }
    if (!p.machine) {
      bar = bar.child(this.toggle("watch", p.watchDue ? "Watch · soon" : "Watch", p.watching, (cx) => this.toggleWatch(cx, p)));
    }
    if (p.run) bar = bar.child(button("stop", "Stop", () => this.stop(p), { danger: true }));
    else {
      const problems = p.result?.tests.filter(isProblem) ?? [];
      if (problems.length && canRun(p.runner, { tests: problems })) {
        bar = bar.child(button("rerun", `Run failed (${problems.length})`, (_e, cx) => this.rerunProblems(cx), { disabled: p.starting }));
      }
      bar = bar.child(button("run", p.starting ? "Starting…" : "Run", (_e, cx) => this.start(cx, {}), { primary: true, disabled: !p.runner || p.starting }));
    }
    bar = bar.child(button("settings", "⚙", (_e, cx) => {
      this.settingsOpen = !this.settingsOpen;
      if (this.settingsOpen) this.commandInput.set_value(localStorage.getItem(`tests.command.${p.id}`) ?? "");
      cx.notify();
    }));
    return bar;
  }

  field(state) {
    const t = theme();
    return Input.new(state).h(30).px(9).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5)
      .font_family(settings().font_family ?? "JetBrains Mono");
  }

  settings(p) {
    const t = theme();
    const detected = p.runner && p.runner.id !== "typed" ? `${p.runner.name}, from ${p.runner.source}: ${displayCommand(p.runner.command)}` : "nothing detected";
    return v_flex().gap(6).px(12).py(10).flex_none().bg(t.raised).border_b(1).border_color(t.border).text_size(12.5)
      .child(div().text_color(t.muted).child(`Test command for this project. Empty: the detected one (${detected}).`))
      .child(h_flex().gap(8).child(div().flex_1().child(this.field(this.commandInput)))
        .child(button("save-command", "Save", (_e, cx) => this.saveCommand(cx), { primary: true })))
      .child(div().text_size(11.5).text_color(t.dim).whitespace_normal()
        .child(`It must write a JUnit report to ${REPORT}. To share one with the team, commit .herdr/tests.json (see the README).`))
      .child(div().pt(6).text_color(t.muted).child("Editor for file:line links (for everyone)."))
      .child(h_flex().gap(8).child(div().flex_1().child(this.field(this.editorInput)))
        .child(button("save-editor", "Save", (_e, cx) => this.saveEditor(cx))));
  }

  running(p) {
    const t = theme();
    const elapsed = Math.round((Date.now() - (p.run.startedAt ?? Date.now())) / 1000);
    return v_flex().px(12).py(8).gap(4).flex_none().bg(t.background).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(div().text_color(t.working).frames(SPIN, 90).child(SPIN[0]))
        .child(div().text_size(12.5).child(`Running ${p.run.scope ?? "tests"}${p.run.adopted ? "" : ` · ${elapsed}s`}`))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(displayCommand(p.run.argv ?? []))))
      .children(p.tail.map((line, i) => div().id(`tail-${i}`).text_size(11.5).text_color(t.dim).truncate()
        .font_family(settings().font_family ?? "JetBrains Mono").child(line || " ")));
  }

  banner(text, color) {
    const t = theme();
    return div().px(12).py(7).flex_none().text_size(12.5).text_color(color).bg(t.background).border_b(1).border_color(t.border)
      .whitespace_normal().child(text);
  }

  message(text, hint) {
    const t = theme();
    return v_flex().flex_1().items_center().justify_center().gap(6).p(24)
      .child(div().text_size(13.5).text_color(t.muted).whitespace_normal().child(text))
      .when(Boolean(hint), (el) => el.child(div().text_size(12).text_color(t.dim).child(hint)));
  }

  setup(p) {
    const t = theme();
    const supported = Object.values(RUNNERS).map((r) => r.name).join(", ");
    return v_flex().flex_1().p(20).gap(10).text_size(13)
      .child(div().text_size(14).font_semibold().child("No test runner found"))
      .child(div().text_color(t.muted).whitespace_normal().child(`Looked in ${p.folder} for ${supported}.`))
      .child(div().text_color(t.muted).whitespace_normal().child(`Open ⚙ and type the command that runs this project's tests and writes a JUnit report to ${REPORT}, for example:`))
      .child(div().text_size(12).text_color(t.dim).font_family(settings().font_family ?? "JetBrains Mono")
        .child(`go test ./... 2>&1 | go-junit-report > ${REPORT}`))
      .child(h_flex().child(button("open-settings", "Set the command", (_e, cx) => { this.settingsOpen = true; cx.notify(); }, { primary: true })));
  }

  visibleGroups(p) {
    const q = this.search.value().trim().toLowerCase();
    const index = new Map(p.result.tests.map((t, i) => [t, i]));
    return p.result.groups.map((g) => {
      let tests = g.tests;
      if (this.problemsOnly && (p.result.counts.failed + p.result.counts.error)) tests = tests.filter(isProblem);
      if (q) tests = tests.filter((t) => `${g.name} ${t.name}`.toLowerCase().includes(q));
      return { ...g, shown: tests.map((t) => ({ test: t, index: index.get(t) })) };
    }).filter((g) => g.shown.length);
  }

  list(p) {
    const t = theme();
    const c = p.result.counts;
    const problems = c.failed + c.error;
    const open = this.expanded.get(p.key) ?? new Set(p.result.groups.filter((g) => g.counts.failed + g.counts.error).map((g) => g.name));
    if (!this.expanded.has(p.key)) this.expanded.set(p.key, open);
    const groups = this.visibleGroups(p);
    const marks = p.history?.marks ?? {};

    const toolbar = h_flex().gap(6).px(10).py(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).child(Input.new(this.search).h(28).px(8).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5)))
      .when(problems > 0, (el) => el
        .child(this.toggle("only-problems", `Failed (${problems})`, this.problemsOnly, () => { this.problemsOnly = true; }))
        .child(this.toggle("all", `All (${c.total})`, !this.problemsOnly, () => { this.problemsOnly = false; })));

    const rows = [];
    if (!problems && !this.search.value().trim()) {
      rows.push(h_flex().id("all-passed").px(12).py(10).gap(8).items_center()
        .child(div().text_size(16).text_color(t.done).child("✓"))
        .child(div().text_size(13).child(`All ${c.passed} tests passed${c.skipped ? `, ${c.skipped} skipped` : ""}.`)));
    }
    groups.forEach((g, gi) => {
      const isOpen = open.has(g.name) || Boolean(this.search.value().trim());
      const bad = g.counts.failed + g.counts.error;
      const { short, space } = splitGroup(g.name);
      rows.push(h_flex().id(`group-${gi}`).h(28).px(10).gap(7).items_center().flex_none().cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { if (open.has(g.name)) open.delete(g.name); else open.add(g.name); cx.notify(); })
        .child(div().w(10).flex_none().text_size(11).text_color(t.muted).child(isOpen ? "▾" : "▸"))
        .child(div().w(12).flex_none().text_color(bad ? t.blocked : g.counts.passed ? t.done : t.dim).child(bad ? GLYPH.failed : g.counts.passed ? GLYPH.passed : GLYPH.skipped))
        .child(div().flex_none().font_semibold().text_size(12.5).child(short))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(space))
        .child(div().flex_none().text_size(11.5).text_color(bad ? t.blocked : t.dim).child(bad ? `${bad}/${g.counts.total}` : String(g.counts.total)))
        .child(button(`run-group-${gi}`, "▶", (_e, cx) => this.start(cx, { group: g.name }), { disabled: Boolean(p.run) || !canRun(p.runner, { group: g.name }) })));
      if (!isOpen) return;
      for (const { test, index } of g.shown) {
        const selected = this.selected?.key === p.key && this.selected.index === index;
        const color = { passed: t.done, failed: t.blocked, error: t.blocked, skipped: t.dim }[test.status];
        rows.push(h_flex().id(`test-${index}`).h(26).pl(30).pr(10).gap(7).items_center().flex_none().cursor_pointer()
          .bg(selected ? t.selected : t.surface).hover((s) => s.bg(selected ? t.selected : t.hover))
          .on_click((_e, cx) => { this.handle.focus(); this.select(cx, p, index); cx.notify(); })
          .child(div().w(12).flex_none().text_color(color).child(GLYPH[test.status]))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(test.status === "skipped" ? t.dim : t.foreground).child(test.name))
          .when(isFlaky(marks[testId(test)]), (el) => el.child(div().flex_none().px(5).rounded(4).bg(t.raised).text_size(10.5).text_color(t.working).child("flaky")))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(test.time ? seconds(test.time) : "")));
      }
    });
    if (!groups.length && this.search.value().trim()) rows.push(div().p(12).text_color(t.dim).child("No test matches the filter."));
    return v_flex().min_h(0)
      .child(toolbar)
      .child(v_flex().id("test-list").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(rows));
  }

  toggle(id, text, on, action) {
    const t = theme();
    return h_flex().id(id).flex_none().px(9).h(26).items_center().rounded(6).text_size(12).cursor_pointer()
      .bg(on ? t.selected : t.surface).text_color(on ? t.foreground : t.muted).border_1().border_color(on ? t.input : t.border)
      .on_click((_e, cx) => { action(cx); cx.notify(); }).child(text);
  }

  side(p) {
    const t = theme();
    const tabs = h_flex().gap(4).px(10).py(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(this.toggle("tab-details", "Details", this.tab === "details", () => { this.tab = "details"; }))
      .child(this.toggle("tab-output", "Output", this.tab === "output", () => { this.tab = "output"; }))
      .child(this.toggle("tab-history", "History", this.tab === "history", () => { this.tab = "history"; }))
      .child(div().flex_1())
      .when(Boolean(p.saved), (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate()
        .child(`${p.saved.scope ?? "all tests"} · exit ${p.saved.exit ?? "?"}`)));
    const body = this.tab === "output" ? this.output(p) : this.tab === "history" ? this.historyView(p) : this.details(p);
    return v_flex().min_h(0).child(tabs).child(body);
  }

  // The last runs, newest first, and the tests that flip between passing and failing.
  historyView(p) {
    const t = theme();
    const runs = p.history?.runs ?? [];
    const flaky = flakyTests(p.history);
    const index = new Map((p.result?.tests ?? []).map((test, i) => [testId(test), i]));
    const strip = (marks) => [...marks].map((m) => (m === "P" ? GLYPH.passed : GLYPH.failed)).join("");
    return v_flex().id("history").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(10)
      .child(div().text_size(13).font_semibold().child(flaky.length ? `Flaky tests (${flaky.length})` : "No flaky tests"))
      .child(div().text_size(12).text_color(t.dim).whitespace_normal()
        .child("A test is flaky when, in its last 10 runs here, it went from passing to failing and back."))
      .children(flaky.map((f, i) => h_flex().id(`flaky-${i}`).gap(8).items_center().cursor_pointer().hover((s) => s.opacity(0.85))
        .on_click((_e, cx) => { const at = index.get(testId(f)); if (at !== undefined) this.select(cx, p, at); cx.notify(); })
        .child(div().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.working).child(strip(f.marks)))
        .child(div().flex_none().text_size(12.5).font_semibold().child(splitGroup(f.group).short))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(f.name))))
      .child(div().pt(8).text_size(13).font_semibold().child(runs.length ? `Last runs (${runs.length})` : "No runs yet"))
      .children(runs.map((r, i) => {
        const bad = r.counts.failed + r.counts.error;
        return h_flex().id(`run-${i}`).gap(10).items_center().text_size(12.5)
          .child(div().w(14).flex_none().text_color(bad ? t.blocked : t.done).child(bad ? GLYPH.failed : GLYPH.passed))
          .child(div().w(86).flex_none().text_color(t.dim).child(ago(r.at)))
          .child(div().flex_1().min_w(0).truncate().child(r.scope ?? "all tests"))
          .child(div().flex_none().text_color(bad ? t.blocked : t.dim).child(bad ? `${bad} of ${r.counts.total} failed` : `${r.counts.total} passed`))
          .child(div().w(64).flex_none().text_right().text_color(t.dim).child(seconds(r.time ?? 0)));
      }));
  }

  output(p) {
    const t = theme();
    const text = p.run ? p.tail.join("\n") : p.log;
    return div().id("output").flex_1().min_h(0).overflow_y_scrollbar().p(10).bg(t.background)
      .child(text
        ? TextView.markdown("output-text", "```\n" + text.replace(/```/g, "ˋˋˋ") + "\n```").selectable(true)
        : div().text_color(t.dim).child("No output yet."));
  }

  details(p) {
    const t = theme();
    const test = this.shownTest(p);
    if (!test) return this.summary(p);
    const loc = this.location(p, test);
    const color = { passed: t.done, failed: t.blocked, error: t.blocked, skipped: t.dim }[test.status];
    const status = { passed: "Passed", failed: "Failed", error: "Error", skipped: "Skipped" }[test.status];
    const text = test.details || test.message;
    const agentList = this.agentsFor(p);
    const problem = isProblem(test);

    const actions = h_flex().gap(8).flex_wrap()
      .when(problem, (el) => el.child(this.sendButton(p, [test], agentList)))
      .child(button("run-test", "Run this test", (_e, cx) => this.start(cx, { test }), { disabled: Boolean(p.run) || !canRun(p.runner, { test }) }))
      .when(Boolean(loc), (el) => el.child(button("open-file", "Open in editor", () => this.openInEditor(loc))))
      .when(Boolean(text), (el) => el.child(button("copy", "Copy", (_e, cx) => cx.write_to_clipboard(this.prompt(p, [test])))));

    return v_flex().id("details").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(10)
      .child(v_flex().gap(3)
        .child(div().text_size(14.5).font_semibold().whitespace_normal().child(test.name))
        .child(h_flex().gap(8).items_center().text_size(12)
          .child(div().text_color(color).font_semibold().child(`${GLYPH[test.status]} ${status}`))
          .child(div().text_color(t.dim).truncate().child(`${test.group}${test.time ? ` · ${seconds(test.time)}` : ""}`))))
      .when(Boolean(loc), (el) => el.child(div().id("location").text_size(12.5).text_color(t.accent).cursor_pointer()
        .hover((s) => s.opacity(0.8)).on_click(() => this.openInEditor(loc))
        .child(`${loc.rel}${loc.line ? `:${loc.line}` : ""}`)))
      .child(actions)
      .when(this.picking && problem, (el) => el.child(this.agentPicker(p, [test], agentList)))
      .when(Boolean(this.excerpt && loc && slash(this.excerpt.file) === slash(loc.file)), (el) => el.child(this.excerptView()))
      .when(Boolean(text), (el) => el.child(TextView.markdown(`detail-${this.selected?.index}`, "```\n" + text.replace(/```/g, "ˋˋˋ") + "\n```").selectable(true)));
  }

  // The failing line with a few lines around it, the failing one marked.
  excerptView() {
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const width = String(this.excerpt.lines.at(-1)?.n ?? 0).length;
    return v_flex().py(6).rounded(8).bg(t.background).border_1().border_color(t.border).font_family(mono).text_size(12)
      .children(this.excerpt.lines.map(({ n, text }) => {
        const hit = n === this.excerpt.line;
        return h_flex().id(`line-${n}`).px(10).gap(10).when(hit, (el) => el.bg(t.selection))
          .child(div().flex_none().text_color(hit ? t.blocked : t.dim).child(String(n).padStart(width, " ")))
          .child(div().flex_1().min_w(0).truncate().text_color(hit ? t.foreground : t.muted).child(text.replace(/\t/g, "    ") || " "));
      }));
  }

  summary(p) {
    const t = theme();
    const c = p.result.counts;
    const problems = p.result.tests.filter(isProblem);
    const agentList = this.agentsFor(p);
    return v_flex().id("summary").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(10)
      .child(div().text_size(18).font_semibold().text_color(problems.length ? t.blocked : t.done)
        .child(problems.length ? `${GLYPH.failed} ${problems.length} of ${c.total} failed` : `${GLYPH.passed} All ${c.total} passed`))
      .child(div().text_size(12.5).text_color(t.muted).whitespace_normal()
        .child(`${c.passed} passed, ${c.failed} failed, ${c.error} errors, ${c.skipped} skipped · ${seconds(p.result.time)}`))
      .when(Boolean(p.saved), (el) => el.child(div().text_size(12).text_color(t.dim).whitespace_normal()
        .child(`Last run: ${p.saved.scope ?? "all tests"}, ${ago(p.saved.finishedAt)}, exit ${p.saved.exit ?? "?"} · ${p.saved.command ?? ""}`)))
      .when(problems.length > 0, (el) => el
        .child(div().text_size(12.5).text_color(t.muted).child("Pick a test on the left for its failure, or hand them all to the agent:"))
        .child(h_flex().gap(8).child(this.sendButton(p, problems, agentList)))
        .when(this.picking && !this.shownTest(p), (el) => el.child(this.agentPicker(p, problems, agentList))));
  }

  sendButton(p, tests, agentList) {
    const label = tests.length > 1 ? `Send ${Math.min(tests.length, MAX_SENT_FAILURES)} failures to agent` : "Send to agent";
    if (!agentList.length) return button("send", label, () => {}, { primary: true, disabled: true });
    if (agentList.length === 1) return button("send", `${label} · ${agentList[0].app ?? agentList[0].title}`, () => this.sendToAgent(p, tests, agentList[0]), { primary: true });
    return button("send", label, (_e, cx) => { this.picking = !this.picking; cx.notify(); }, { primary: true });
  }

  agentPicker(p, tests, agentList) {
    const t = theme();
    return v_flex().gap(4).p(8).rounded(8).bg(t.background).border_1().border_color(t.border)
      .child(div().text_size(11.5).text_color(t.dim).child("Send to which agent?"))
      .children(agentList.map((a) => h_flex().id(`agent-${a.address}`).gap(8).px(8).h(28).items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).on_click(() => this.sendToAgent(p, tests, a))
        .child(div().text_size(12.5).font_semibold().child(a.app ?? a.title))
        .child(div().text_size(11.5).text_color(t.dim).truncate().child(`${a.space_name} · ${a.tab_name || "tab " + a.tab_index}`))));
  }
}
