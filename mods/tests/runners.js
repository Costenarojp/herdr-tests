// Which command runs a project's tests and writes a JUnit report, and how to
// narrow it to one test or one group. Pure: the caller passes `read(path)`,
// which resolves with a project file's text or null, so `npm test` runs it too.
//
// A project can name its own command in `.herdr/tests.json`:
//   { "command": ["php", "artisan", "test", "--log-junit", "{report}"],
//     "filter": ["--filter", "{name_regex}"] }
// {report} is where the runner must write the JUnit XML. In filter: {name},
// {name_regex}, {group}, {group_regex}, {method}, {class} and {file}.

export const REPORT = "{report}";

// Regex-escaped, for runners whose filter is a regular expression.
export const regex = (s) => String(s).replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");

// PHPUnit names data-provider cases "test_x with data set #0".
const method = (name) => name.replace(/ with data set .*$/s, "");
const shortClass = (group) => group.split(/[\\.]/).pop();

const PHP_FILTER = {
  test: (t) => ["--filter", `${regex(shortClass(t.group))}::${regex(method(t.name))}`],
  group: (g) => ["--filter", regex(shortClass(g))],
};

export const RUNNERS = {
  laravel: {
    name: "Laravel (php artisan test)",
    plain: ["php", "artisan", "test"],
    command: ["php", "artisan", "test", "--log-junit", REPORT],
    ...PHP_FILTER,
  },
  pest: {
    name: "Pest",
    plain: ["php", "vendor/bin/pest"],
    command: ["php", "vendor/bin/pest", "--log-junit", REPORT],
    ...PHP_FILTER,
  },
  phpunit: {
    name: "PHPUnit",
    plain: ["php", "vendor/bin/phpunit"],
    command: ["php", "vendor/bin/phpunit", "--log-junit", REPORT],
    ...PHP_FILTER,
  },
  vitest: {
    name: "Vitest",
    plain: ["npx", "vitest", "run"],
    command: ["npx", "vitest", "run", "--reporter=default", "--reporter=junit", `--outputFile.junit=${REPORT}`],
    test: (t) => ["-t", `^${regex(t.name.split(" > ").join(" "))}$`],
    group: (g) => [g],
  },
  node: {
    name: "node --test",
    plain: ["node", "--test"],
    command: ["node", "--test", "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=junit", `--test-reporter-destination=${REPORT}`],
    test: (t) => ["--test-name-pattern", `^${regex(t.name)}$`],
    group: (g) => ["--test-name-pattern", `^${regex(g)}`],
  },
  pytest: {
    name: "pytest",
    plain: ["python", "-m", "pytest"],
    command: ["python", "-m", "pytest", `--junitxml=${REPORT}`],
    test: (t) => ["-k", t.name.replace(/\[.*\]$/s, "")],
    group: (g) => ["-k", g.split(".").pop()],
  },
};

function json(text) {
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return undefined; }
}

const isArgv = (v) => Array.isArray(v) && v.length > 0 && v.every((a) => typeof a === "string");

// The command without the report: what a person would type. Drops the
// argument holding {report}, and the flag before it ("--log-junit {report}").
export function withoutReport(argv) {
  const out = [];
  for (const a of argv) {
    if (!a.includes(REPORT)) { out.push(a); continue; }
    const prev = out[out.length - 1];
    if (!a.startsWith("-") && prev?.startsWith("-") && !prev.includes("=")) out.pop();
  }
  return out;
}

// A command typed in the panel, as a runner without filters.
export function commandRunner(text) {
  const command = splitCommand(text);
  if (!command.length) throw new Error("Type the command that runs the tests");
  if (!command.some((a) => a.includes(REPORT))) throw new Error(`The command must write a JUnit report to ${REPORT}`);
  return { id: "typed", name: "Your command", source: "this panel", command, plain: withoutReport(command) };
}

// The project's own command, from .herdr/tests.json.
function custom(config) {
  if (config === undefined) throw new Error(".herdr/tests.json is not valid JSON");
  if (!isArgv(config?.command)) throw new Error('.herdr/tests.json needs "command": an array of strings');
  if (!config.command.some((a) => a.includes(REPORT))) throw new Error(`.herdr/tests.json: the command must write the JUnit report to ${REPORT}`);
  if (config.filter !== undefined && !isArgv(config.filter)) throw new Error('.herdr/tests.json: "filter" must be an array of strings');
  const fill = (vars) => config.filter.map((a) => a.replace(/\{(\w+)\}/g, (whole, k) => (k in vars ? vars[k] : whole)));
  return {
    id: "custom",
    name: config.name || ".herdr/tests.json",
    source: ".herdr/tests.json",
    command: config.command,
    plain: withoutReport(config.command),
    test: config.filter && ((t) => fill({
      name: t.name, name_regex: regex(t.name), group: t.group, group_regex: regex(t.group),
      method: method(t.name), class: shortClass(t.group), file: t.file ?? "",
    })),
    group: config.filter && ((g) => fill({ name: g, name_regex: regex(g), group: g, group_regex: regex(g), method: "", class: shortClass(g), file: "" })),
  };
}

const runner = (id, source) => ({ id, source, ...RUNNERS[id] });

// Looks at the project's files and picks a runner, or null.
export async function detectRunner(read) {
  const config = json(await read(".herdr/tests.json"));
  if (config !== null) return custom(config);

  if (await read("artisan") !== null) return runner("laravel", "artisan");
  if (await read("vendor/bin/pest") !== null) return runner("pest", "vendor/bin/pest");
  if (await read("phpunit.xml") !== null || await read("phpunit.xml.dist") !== null) return runner("phpunit", "phpunit.xml");

  const pkg = json(await read("package.json"));
  if (pkg) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.vitest) return runner("vitest", "package.json");
    if (/\bnode\b[^&|;]*\s--test\b/.test(pkg.scripts?.test ?? "")) return runner("node", "package.json");
  }

  const pyproject = await read("pyproject.toml");
  const setupCfg = await read("setup.cfg");
  const tox = await read("tox.ini");
  if (await read("pytest.ini") !== null || await read("conftest.py") !== null
    || /\[tool\.pytest/.test(pyproject ?? "") || /\[tool:pytest\]/.test(setupCfg ?? "") || /\[pytest\]/.test(tox ?? "")) {
    return runner("pytest", "pytest config");
  }
  return null;
}

// The argv to run: the runner's command with the report path in, plus the
// filter for one test or one group when given.
export function buildCommand(r, report, { test, group } = {}) {
  const argv = r.command.map((a) => a.split(REPORT).join(report));
  if (test && r.test) return [...argv, ...r.test(test)];
  if (group && r.group) return [...argv, ...r.group(group)];
  return argv;
}

// The command a person or an agent runs for the same scope, without the report.
export function plainCommand(r, { test, group } = {}) {
  const argv = r.plain ?? withoutReport(r.command);
  if (test && r.test) return [...argv, ...r.test(test)];
  if (group && r.group) return [...argv, ...r.group(group)];
  return argv;
}

// For showing a command to a person or an agent: quoted only where needed.
export function displayCommand(argv) {
  return argv.map((a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, "\\$1")}"`)).join(" ");
}

// A command typed in the panel ("npm run test:junit -- --out {report}") as argv.
// Quotes work as in a shell, also inside a word (--out='{report}').
export function splitCommand(text) {
  const out = [];
  let word = null;
  let quote = null;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") {
      if (c === "'") quote = null; else word += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < s.length) word += s[++i];
      else word += c;
    } else if (/\s/.test(c)) {
      if (word !== null) { out.push(word); word = null; }
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else word = (word ?? "") + c;
  }
  if (word !== null) out.push(word);
  return out;
}
