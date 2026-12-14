import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isWatchedChange, watchedChanges } from "../mods/tests/watch.js";

describe("isWatchedChange", () => {
  const root = "C:\\work\\shop";

  it("counts source and test files", () => {
    assert.equal(isWatchedChange("C:\\work\\shop\\app\\Order.php", root), true);
    assert.equal(isWatchedChange("C:/work/shop/tests/Feature/OrderTest.php", root), true);
    assert.equal(isWatchedChange("C:\\work\\shop\\src\\cart.test.ts", root), true);
    assert.equal(isWatchedChange("C:\\work\\shop\\phpunit.xml", root), true);
  });

  it("ignores what a test run writes, and dependencies", () => {
    for (const p of [
      "C:\\work\\shop\\storage\\logs\\laravel.log",
      "C:\\work\\shop\\vendor\\x\\y.php",
      "C:\\work\\shop\\node_modules\\a\\index.js",
      "C:\\work\\shop\\.git\\index",
      "C:\\work\\shop\\.phpunit.result.cache",
      "C:\\work\\shop\\coverage\\lcov.info",
      "C:\\work\\shop\\src\\__pycache__\\a.cpython-312.pyc",
      "C:\\work\\shop\\README.md",
      "C:\\work\\shop\\app\\.Order.php.swp",
    ]) assert.equal(isWatchedChange(p, root), false, p);
  });

  it("ignores paths outside the project, and counts the root itself", () => {
    assert.equal(isWatchedChange("C:\\work\\other\\a.php", root), false);
    assert.equal(isWatchedChange("C:\\work\\shopping\\a.php", root), false);
    assert.equal(isWatchedChange("C:\\work\\shop", root), true);
  });

  it("reads the extended-length paths Windows reports", () => {
    assert.equal(isWatchedChange("\\\\?\\C:\\work\\shop\\app\\Order.php", root), true);
    assert.equal(isWatchedChange("\\\\?\\C:\\work\\shop\\storage\\logs\\a.log", root), false);
    assert.equal(isWatchedChange("\\\\?\\UNC\\srv\\share\\app\\A.php", "//srv/share"), true);
  });

  it("filters a batch", () => {
    assert.deepEqual(watchedChanges(["/p/app/A.php", "/p/storage/x.log"], "/p"), ["/p/app/A.php"]);
    assert.deepEqual(watchedChanges(undefined, "/p"), []);
  });
});
