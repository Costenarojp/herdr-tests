import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectRunner, buildCommand, displayCommand, splitCommand, regex, plainCommand, withoutReport, commandRunner } from "../mods/tests/runners.js";

// A project as a map of file name → text.
const project = (files) => async (path) => (path in files ? files[path] : null);

describe("detectRunner", () => {
  it("picks Laravel when there is an artisan file", async () => {
    const r = await detectRunner(project({ artisan: "#!/usr/bin/env php", "phpunit.xml": "<phpunit/>" }));
    assert.equal(r.id, "laravel");
    assert.deepEqual(buildCommand(r, "/tmp/r.xml"), ["php", "artisan", "test", "--log-junit", "/tmp/r.xml"]);
  });

  it("picks Pest, then PHPUnit", async () => {
    assert.equal((await detectRunner(project({ "vendor/bin/pest": "x" }))).id, "pest");
    assert.equal((await detectRunner(project({ "phpunit.xml.dist": "x" }))).id, "phpunit");
  });

  it("reads package.json for Vitest and node --test", async () => {
    const vitest = await detectRunner(project({ "package.json": JSON.stringify({ devDependencies: { vitest: "^3" } }) }));
    assert.equal(vitest.id, "vitest");
    const node = await detectRunner(project({ "package.json": JSON.stringify({ scripts: { test: "node --test" } }) }));
    assert.equal(node.id, "node");
    assert.ok(buildCommand(node, "r.xml").includes("--test-reporter-destination=r.xml"));
  });

  it("finds pytest by its config", async () => {
    assert.equal((await detectRunner(project({ "pyproject.toml": "[tool.pytest.ini_options]\n" }))).id, "pytest");
    assert.equal((await detectRunner(project({ "conftest.py": "" }))).id, "pytest");
  });

  it("returns null when nothing matches", async () => {
    assert.equal(await detectRunner(project({ "README.md": "hi", "package.json": "{}" })), null);
  });

  it("prefers the project's .herdr/tests.json", async () => {
    const config = { command: ["make", "test", "JUNIT={report}"], filter: ["ONLY={name_regex}"] };
    const r = await detectRunner(project({ ".herdr/tests.json": JSON.stringify(config), artisan: "x" }));
    assert.equal(r.id, "custom");
    assert.deepEqual(buildCommand(r, "out.xml", { test: { name: "a.b", group: "G" } }), ["make", "test", "JUNIT=out.xml", "ONLY=a\\.b"]);
  });

  it("explains a bad .herdr/tests.json", async () => {
    await assert.rejects(detectRunner(project({ ".herdr/tests.json": "{oops" })), /not valid JSON/);
    await assert.rejects(detectRunner(project({ ".herdr/tests.json": '{"command": "make test"}' })), /array of strings/);
    await assert.rejects(detectRunner(project({ ".herdr/tests.json": '{"command": ["make", "test"]}' })), /\{report\}/);
  });
});

describe("filters", () => {
  it("narrows PHPUnit to one test or one class", async () => {
    const r = await detectRunner(project({ artisan: "x" }));
    const test = { group: "Tests\\Feature\\OrderTest", name: "test_store with data set #2" };
    assert.deepEqual(buildCommand(r, "r.xml", { test }).slice(-2), ["--filter", "OrderTest::test_store"]);
    assert.deepEqual(buildCommand(r, "r.xml", { group: "Tests\\Feature\\OrderTest" }).slice(-2), ["--filter", "OrderTest"]);
  });

  it("escapes regex characters in names", () => {
    assert.equal(regex("a.b(c)*"), "a\\.b\\(c\\)\\*");
  });
});

describe("commands as text", () => {
  it("quotes only what needs quoting", () => {
    assert.equal(displayCommand(["php", "artisan", "test", "--filter", "A::b c"]), 'php artisan test --filter "A::b c"');
  });

  it("splits a typed command, keeping quoted parts", () => {
    assert.deepEqual(splitCommand(`npm run "test junit" -- --out='{report}'`), ["npm", "run", "test junit", "--", "--out={report}"]);
    assert.deepEqual(splitCommand(`a "b \\"c\\"" 'd e'`), ["a", 'b "c"', "d e"]);
  });
});

describe("plain commands", () => {
  it("drops the report and its flag", async () => {
    const r = await detectRunner(project({ artisan: "x" }));
    assert.deepEqual(plainCommand(r, { test: { group: "Tests\\Unit\\ATest", name: "test_a" } }), ["php", "artisan", "test", "--filter", "ATest::test_a"]);
    assert.deepEqual(withoutReport(["make", "test", "--junit", "{report}", "--out={report}", "-v"]), ["make", "test", "-v"]);
    assert.deepEqual(commandRunner("npm test -- --junit {report}").plain, ["npm", "test", "--"]);
    assert.throws(() => commandRunner("npm test"), /\{report\}/);
  });
});
