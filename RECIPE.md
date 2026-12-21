# Tests

A panel that runs the test suite of the project in the shown space and shows the result: a count of what passed and failed, the failed tests grouped by class or file, and for each failure its message, its `file:line` and the lines of code around it. One click sends a failure to the space's coding agent with the command that runs just that test.

![Tests](preview.png)

## What you see

- **Header bar** (44 px, `chrome` background, `border` line below), left to right:
  - "Tests" in 14 px semibold, then the project's name and folder in `dim` 12.5 px, truncated;
  - after a run: `✓ n` in `done`, `✗ n` in `blocked` (failed plus errors), `⊘ n` in `dim` (skipped), each 12.5 px semibold, then the run's time and "· 2 min ago" in `dim`;
  - **Watch**, a toggle (on: `selected` background; "Watch · soon" while a run is waiting for the changes to settle); not shown for a project on another machine;
  - **Run failed (n)** (when something failed and the runner can narrow to those tests), **Run** (primary, `solid`), or **Stop** in `blocked` while running;
  - **⚙**, which opens the settings strip.
- **Settings strip** (`raised` background): the project's test command (a monospace input; empty means the detected one, which it names), then the editor command for `file:line` links. Each has Save; Enter saves too.
- **Running strip** (while a run is on): a braille spinner (`⠋⠙⠹…`, 90 ms, in `working`), "Running all tests · 12s" (or the test or group being run), the command in `dim`, then the last 8 lines of the run's output in the user's terminal font, `dim`, 11.5 px.
- **Error banner** in `blocked`, when a run could not start or wrote no report.
- **Body**, split in two when the panel is 760 px wide or more (list 42% of the width, at least 320 px), stacked otherwise (details 45% of the height):
  - **List:** a filter input, then **Failed (n)** / **All (n)** toggles when something failed. Then one row per group (28 px): `▾`/`▸`, `✗`/`✓`/`⊘`, the short class name in semibold, its namespace in `dim`, "bad/total" (in `blocked` when something failed) and a ▶ button that runs only that group. Under an open group, one row per test (26 px, indented 30 px): the glyph in its color, the name, a "flaky" mark (10.5 px, `working`, on `raised`) when it flips between passing and failing, its time in `dim`; the selected one on `selected`. Groups with failures start open. With nothing failed: "✓ All n tests passed."
  - **Side**, with **Details** / **Output** / **History** toggles and "scope · exit n" on the right:
    - **Details** of the selected test: its name (14.5 px semibold), "✗ Failed · group · time", the location as an `accent` link, the buttons **Send to agent** (primary), **Run this test**, **Open in editor**, **Copy**, then the code around the failing line (4 lines before, 3 after, line numbers in `dim`, the failing line on `selection` with its number in `blocked`), then the failure's full text as a selectable code block.
    - With no test selected, a summary: "✗ 3 of 312 failed" (18 px, `blocked`) or "✓ All 312 passed" (`done`), the counts, "Last run: …, exit n · command", and **Send n failures to agent**.
    - **Output**: what the test command printed, as a selectable code block.
    - **History**: "Flaky tests (n)", each with its last outcomes as a strip of ✓ and ✗ in `working` and its name (click: select it), then "Last runs (n)": per run ✗/✓, how long ago, the scope, "n of N failed" or "N passed", its time.
- **Empty states:** "Open a space with a project folder…", "Looking for the tests…", "Press Run to run php artisan test" (with "ctrl-alt-r runs the tests of the shown space."), and "No test runner found" with the runners it looked for, an example and **Set the command**.

## How it behaves

- **Which project:** the shown space's folder (where its first terminal is now, else the space's folder) and its machine. `props.folder` (and `props.machine`) pins a copy to one project. Each project keeps its last result, so switching spaces switches what the panel shows.
- **Finding the runner** (again before every run, so edits apply): `.herdr/tests.json`, else `artisan` (Laravel), `vendor/bin/pest`, `phpunit.xml(.dist)`, `vitest` in `package.json`, `node --test` in its `test` script, then pytest config. A command typed in ⚙ wins over all of them, for that project only.
- **Running:** `hc run --bg --json --name tests-<id> --no-notify --no-parent --label herdr-tests=1 --cwd <folder> [--on <machine>] -- <command>`, the command with `{report}` replaced by a fresh report path. Once a second it asks `hc get <address> --json`; while the terminal is live it reads its screen for the running strip. When it ends: the last 4000 lines of output (`hc read <address> --lines 4000`), the report (`readTextFile`), `hc rm <address>`, the report file deleted.
- **Result:** parsed from the JUnit XML; a run of some tests or a group replaces those tests in the last full result.
- **Run failed:** the failed tests in one run when the runner can: PHPUnit/Pest `--filter (?:A::x|B::y)`, Vitest and Jest `-t` with an alternation, node `--test-name-pattern` once per test, pytest `-k "a or b"`, Go `-run`, or a `.herdr/tests.json` filter with `{name_regex}`. Otherwise the button is not shown and the command runs everything.
- **Watch mode** (per project, kept in `localStorage`): `watchFolder` on the project folder in a loop; a batch with a source file (watch.js: code and config extensions, outside `.git`, `vendor`, `node_modules`, `storage`, `bootstrap`, build and cache folders, not `.log`/`.tmp`/editor swap files) schedules a run 1.5 s later, and later changes push it back. When due and nothing runs: the failed tests, else all; when a watch run of the failed tests ends with all passing, the whole suite runs once (regressions elsewhere). Quiet: if another copy already started it, nothing is shown.
- **History** (`history.js`, in `localStorage`): the last 20 runs ({at, scope, exit, counts, time}) and, for each test that ever failed here, its last 10 outcomes (P/F). Flaky = both letters and at least two changes ("FFFP" is a fix, not flaky).
- **Badge and status:** every second it shares `tests.status` (project folder → {machine, text, failed, passed, total, running, at}) when it changed, and renames each tab holding a Tests pane whose name matches `Tests` or `Tests ✓/✗/▶…` to `Tests ✗ n`, `Tests ✓` or `Tests ▶`, for that space's project. A copy that knows nothing about a project leaves its tabs alone.
- **Several copies** (a tab and the overlay): one run, one finisher. A copy adopts a run another copy started (from `localStorage`), and only the copy that still finds the run there when it ends reads the report and records it; the others reload the saved result when its stamp (`tests.stamp.<id>`) is newer.
- **Keyboard** (`"focusable": true`; clicking a test also gives the keyboard): ↑/↓ or k/j through the listed tests, Enter runs the selected one, r all, f the failed ones, w watch, h history, s send, o editor, c copy, / filter, Esc clears the selection. A notification says "n of N failed (scope)" (error) or "All N passed (scope)" (success). With no report: "The command ended with exit code n without writing a JUnit report. See Output.", and the Output tab opens. Stopped: "Stopped."
- **Reloads:** the run lives in herdr-core and in `localStorage`, so a reloaded panel picks it back up and finishes it.
- **Send to agent:** the agents of the project's space, or all agents when it has none. One agent: the button sends straight to it ("Send to agent · claude-code"); more: it lists them. It types the prompt with `hc send` (which presses Enter) and focuses the agent. The prompt: "This test fails in <project>.", "Failed: Class › test (path:line)", up to 60 lines of the failure, and "Fix the cause, then run just this test with: <command>". For several failures, up to 10 of them and the suite's command.
- **Open in editor:** the editor command (default `code -g {file}:{line}`) through `hc exec`; on Windows `hc exec` doesn't try `.cmd` shims, so when the program isn't found it runs `<name>.cmd` (`code.cmd`). If that fails too, the system's default app opens the file (the platform comes from `window().platform`: `process.platform` is not "win32" inside Herdr).
- **Copy** puts the same text the agent gets on the clipboard.
- **Keys** (`keys.json`): `ctrl-alt-y` opens a Tests tab, `ctrl-alt-shift-y` toggles the overlay, `ctrl-alt-r` runs `tests.run`. Mod commands: `tests.run`, `tests.rerun-failed`, `tests.toggle-watch`, `tests.history`, `tests.next-failure`, `tests.prev-failure` (all in the palette).

## Built from

- **Files:** `mods/tests/main.js` (the view), `mods/tests/junit.js` (a dependency-free JUnit XML parser: groups, counts, times, failure locations, merging a partial run), `mods/tests/runners.js` (runner detection, commands and filters for one test, several tests or a group), `mods/tests/watch.js` (which changes count in watch mode), `mods/tests/history.js` (runs and flaky tests). The last four import nothing from Herdr, so `npm test` checks them with `node:test`, the parser against reports in `test/fixtures`.
- **`mod.json`:** `place: "none"`, `focusable: true`, an overlay `{kind: "dialog", width: 0.9, height: 0.85}`, and palette entries for `tab.new {mod: "tests", name: "Tests"}`, `mod.open {name: "tests"}` and the six mod commands.
- **Herdr functions:** `spaces`, `panes`, `agents`, `hc`, `readTextFile`, `watchFolder`, `notify`, `setShared`, `run("agent.focus")`, `run("tab.rename")`, `nextCommand` (including "focus"), `props`, `theme`, `settings` (the terminal font), `window()?.visible`, `checking`, `appHome`; `fs/promises` `mkdir` and `unlink`; `localStorage`; `cx.focus_handle`, `track_focus`, `on_key_down`.
- **Widgets:** `InputState`/`Input`, `TextView.markdown(...).selectable(true)`, `.frames` for the spinner, `cx.write_to_clipboard`.
- **Group names:** the testcase's `class`, else its `classname` unless generic ("test"), else its suite's name. PHPUnit data-provider cases ("test_x with data set #0") stay in their class.
- **Locations:** the testcase's `file`/`line`, moved to the frame in the same file when the failure names one (the failing line, not the test's first line); else the first frame in the project, skipping `vendor/`, `node_modules/` and `node:` frames; `file:///` URLs read as paths.

**This mod runs programs** (the project's test command through `hc run`, `hc`, the editor), **reads files outside its folder** (the project's runner files, JUnit reports, the failing source file) and **writes JUnit reports** under `data/tests/reports/` in the app home (or `/tmp` on another machine). It makes no network requests.

## Watch out

- **`hc get` by name finds live terminals only:** keep the address `hc run --json` returns and use it for `get`, `read` and `rm`.
- **`fs/promises` here has `unlink`, not `rm`.** A throw inside a spawned task is swallowed, so guard every finish step and always clear the "checking" flag.
- **Rows inside an `h_flex` are centered vertically:** give the list and the side `h_full()`.
- **Mod commands reach shown copies only:** `herdr-app do tests.run` answers "unknown command" while no copy is on screen.
- **Watch mode on Windows and macOS sees every change under the folder,** ignored folders included, and a test run writes logs there: without the source-file filter each run starts the next.
- **Windows reports changed paths in extended-length form** (`\\?\D:\x\a.php`, `\\?\UNC\server\share`): strip the prefix before comparing with the project folder, or no change ever counts.
- **A copy only redraws on `cx.notify()` or when Herdr's live data changes:** state set in a long-running task (the watch loop) does not show until something notifies.
- **`localStorage` is per mod and props:** a copy pinned with `props.folder` keeps its own results, history and watch setting, apart from the copies that follow the space.
- **Several copies share `localStorage` but not memory:** without the ownership check two copies would both record a run, and with a blank status one would rename the tab back and forth with the other.
- **No per-space badge API:** `setBadge` is the macOS Dock's, shared by every mod; renaming the panel's own tabs is the visible badge.
- **Report folder:** `data/tests/` also holds the mod's `localStorage` file; reports go in `data/tests/reports/`.
- **node --test:** its JUnit `classname` is always "test" (group by the suite), the line is only in the stack (`file:///…:19:12`), and skipped tests carry `message="true"`.
- **Long suites:** nothing is lost if the panel closes mid-run; but if the terminal is removed before the panel sees it end, the result is gone ("The run ended while this view was closed").
- **Limits:** 10 failures per prompt, 60 lines each; 4000 lines of output kept for the Output tab (400 saved across reloads); failure texts over 20 000 characters are cut; 20 runs and 500 tracked tests in the history.
- **Go and Jest:** Go needs `gotestsum` on the PATH, and Jest needs `jest-junit` in the project. cargo-nextest only writes JUnit to a path set in `.config/nextest.toml`, so it goes through `.herdr/tests.json` with a script that copies the report to `{report}`.

## Done when

- **Detection:** opening it on `examples/demo` shows "Press Run to run node --test"; on a Laravel project, "php artisan test".
- **Run:** Run on `examples/demo` shows the running strip, then `✓ 7 ✗ 2 ⊘ 1`, a "2 of 10 failed" notification, and the groups discount and shipping open with one failure each; no `tests-*` terminal is left in `hc ls --all`.
- **Details:** clicking "takes half off with HALF" shows `test/cart.test.js:19`, the code around line 19 with that line marked, and the assertion text.
- **One test:** Run this test runs only that test, and the counts update in place.
- **Run failed:** on `examples/demo`, Run failed (2) runs the two failing tests only ("Last run: 2 failed tests") and the counts stay 10.
- **Badge:** in a space whose folder is `examples/demo`, the Tests tab reads `Tests ✗ 2` after a run.
- **Watch:** with Watch on, fixing the HALF discount in `examples/demo/src/cart.js` runs the failed tests within about 2 seconds and the badge turns `Tests ✗ 1`; a change to a `.log` file runs nothing.
- **History:** after failing, passing and failing again, the test shows the "flaky" mark and History lists it with ✗✓✗.
- **Agent:** Send to agent types the failure into an agent and focuses it.
- **No runner:** a folder with no tests shows "No test runner found"; a command with `{report}` saved in ⚙ makes Run work.
- **Check:** `herdr-app check mods/tests` passes, and `npm test` passes.
