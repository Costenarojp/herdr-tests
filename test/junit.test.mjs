import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseJUnit, parseXml, locations, testLocation, isProblem, mergeResults } from "../mods/tests/junit.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const byName = (report, name) => report.tests.find((t) => t.name === name);

describe("parseXml", () => {
  it("decodes entities, CDATA and self-closing tags", () => {
    const root = parseXml('<a x="1 &amp; 2" y=\'&#65;&#x42;\'><b/><c><![CDATA[<raw> & co]]> &lt;ok&gt;</c></a>');
    const a = root.children[0];
    assert.deepEqual(a.attrs, { x: "1 & 2", y: "AB" });
    assert.equal(a.children[0].name, "b");
    assert.equal(a.children[1].text, "<raw> & co <ok>");
  });
});

describe("parseJUnit with PHPUnit", () => {
  const report = parseJUnit(fixture("phpunit.xml"));

  it("counts every outcome", () => {
    assert.deepEqual(report.counts, { total: 6, passed: 3, failed: 1, error: 1, skipped: 1 });
  });

  it("groups by class, with data-provider cases in their class", () => {
    assert.deepEqual(report.groups.map((g) => [g.name, g.counts.total]), [
      ["Tests\\Feature\\OrderControllerTest", 4],
      ["Tests\\Feature\\PriceTest", 2],
    ]);
    assert.equal(byName(report, 'test_formats_prices with data set "cents"').group, "Tests\\Feature\\PriceTest");
  });

  it("keeps the failure's message and details", () => {
    const t = byName(report, "test_store_requires_a_customer");
    assert.equal(t.status, "failed");
    assert.equal(t.type, "PHPUnit\\Framework\\ExpectationFailedException");
    assert.match(t.details, /Expected response status code \[422\] but received 201/);
    assert.ok(isProblem(t));
  });

  it("points at the failing line in the test file, not the test's first line", () => {
    assert.deepEqual(testLocation(byName(report, "test_store_requires_a_customer"), "/home/dev/shop"),
      { file: "/home/dev/shop/tests/Feature/OrderControllerTest.php", line: 31 });
  });

  it("marks errors apart from failures", () => {
    assert.equal(byName(report, "test_destroy_deletes_the_order").status, "error");
    assert.equal(byName(report, "test_needs_the_payment_gateway").status, "skipped");
  });

  it("adds the times up", () => {
    assert.ok(Math.abs(report.time - 0.912345) < 1e-6);
  });
});

describe("parseJUnit with node:test", () => {
  const report = parseJUnit(fixture("node-test.xml"));

  it("groups by describe block when classname is generic", () => {
    assert.deepEqual(report.groups.map((g) => g.name), ["subtotal", "discount", "shipping", "formatPrice"]);
    assert.deepEqual(report.counts, { total: 10, passed: 7, failed: 2, error: 0, skipped: 1 });
  });

  it("finds the line in a file:// stack frame", () => {
    assert.deepEqual(testLocation(byName(report, "takes half off with HALF"), "/home/dev/shop"),
      { file: "/home/dev/shop/test/cart.test.js", line: 19 });
  });

  it("does not show node's message=\"true\" on skipped tests", () => {
    assert.equal(byName(report, "uses the locale's currency").message, "");
  });
});

describe("parseJUnit with Vitest", () => {
  const report = parseJUnit(fixture("vitest.xml"));

  it("groups by file and reports a suite that failed to load", () => {
    assert.deepEqual(report.groups.map((g) => g.name), ["src/cart.test.ts", "src/broken.test.ts"]);
    const broken = report.tests.find((t) => t.group === "src/broken.test.ts");
    assert.equal(broken.status, "error");
    assert.match(broken.message, /Failed to load url/);
  });

  it("finds a relative location in the failure", () => {
    assert.deepEqual(testLocation(byName(report, "cart > applies the HALF code")), { file: "src/cart.test.ts", line: 12 });
  });
});

describe("parseJUnit with pytest", () => {
  const report = parseJUnit(fixture("pytest.xml"));

  it("groups by module and reads the location from the traceback", () => {
    assert.deepEqual(report.counts, { total: 3, passed: 1, failed: 1, error: 0, skipped: 1 });
    assert.equal(report.groups[0].name, "tests.test_cart");
    assert.deepEqual(testLocation(byName(report, "test_half_discount")), { file: "tests/test_cart.py", line: 9 });
  });
});

describe("parseJUnit errors", () => {
  it("rejects text that is not a JUnit report", () => {
    assert.throws(() => parseJUnit("<html><body>nope</body></html>"), /Not a JUnit report/);
    assert.throws(() => parseJUnit(""), /Not a JUnit report/);
  });

  it("accepts an empty suite", () => {
    assert.deepEqual(parseJUnit('<testsuites name="x" tests="0"></testsuites>').counts, { total: 0, passed: 0, failed: 0, error: 0, skipped: 0 });
  });
});

describe("locations", () => {
  it("skips vendored and runtime frames", () => {
    const text = "/app/vendor/x/Y.php:10\nnode:internal/test:5\n/app/node_modules/z/i.js:3\n/app/src/a.php:7";
    assert.deepEqual(locations(text), [{ file: "/app/src/a.php", line: 7 }]);
  });

  it("reads Windows paths", () => {
    assert.deepEqual(locations("C:\\work\\shop\\tests\\ATest.php:42"), [{ file: "C:\\work\\shop\\tests\\ATest.php", line: 42 }]);
  });
});

describe("mergeResults", () => {
  it("updates the tests that ran again and keeps the others", async () => {
    const full = parseJUnit(fixture("node-test.xml"));
    const again = parseJUnit('<testsuites><testsuite name="discount"><testcase name="takes half off with HALF" classname="test" time="0.001"/></testsuite></testsuites>');
    const merged = mergeResults(full, again);
    assert.equal(byName(merged, "takes half off with HALF").status, "passed");
    assert.equal(byName(merged, "is free from 100").status, "failed");
    assert.deepEqual(merged.counts, { total: 10, passed: 8, failed: 1, error: 0, skipped: 1 });
    assert.equal(merged.time, full.time);
  });
});
