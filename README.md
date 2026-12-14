# herdr-tests

![Tests in Herdr](preview.png)

A **Tests** panel for the [Herdr](https://herdr.dev) desktop app. It runs the test suite of the project you are looking at, lists what passed and what failed, shows each failure next to the line of code it points at, and hands a failure to your coding agent with one click.

- **Any runner that writes JUnit XML.** It finds Laravel (`php artisan test`), Pest, PHPUnit, Vitest, Jest (with jest-junit), `node --test`, pytest and Go (with gotestsum) on its own; anything else works with one line of config.
- **Follows the shown space.** Switch spaces and the panel switches projects, keeping each project's last result.
- **Runs in a herdr-core terminal.** A long suite keeps going if the panel reloads, can be stopped, and its output is one click away.
- **Failures you can act on.** Each one shows its message, its `file:line` (opens in your editor) and the lines around it. **Send to agent** types the failure into the space's agent, with the command that runs just that test.
- **Just what failed.** Run the failed tests again, a single test or a whole class; the result merges into the last full run.
- **Watch mode.** Save a source file and the failed tests (or all, when nothing failed) run again.
- **History and flaky tests.** The last 20 runs, and the tests that keep flipping between passing and failing.
- **A badge on the tab.** The Tests tab reads `Tests ✗ 2`, `Tests ✓` or `Tests ▶` while it runs.
- **Keyboard.** Move through the failures, run, send and open without the mouse.

Requires Herdr desktop. No dependencies.

## Installing

**From the gallery:** at herdr.dev/mods, open **tests** and ask Herdr's agent to add it, e.g. *"add the mod https://github.com/Costenarojp/herdr-tests"*. It copies `mods/tests/` into your mods and merges `keys.json` into your shortcuts.

**From a clone** (run it again after every change: Herdr reloads only files that really live in `mods/`, so a symlink to the clone does not work):

```bash
npm run install-mod     # copies mods/tests to ~/.config/herdr-app/mods/tests
herdr-app check ~/.config/herdr-app/mods/tests
```

## Using it

- **Open it:** `Ctrl+Alt+Y` opens it in a new tab, `Ctrl+Alt+Shift+Y` peeks at it on top of everything. The command palette (`Ctrl+Shift+P`) has **Tests: open in a tab** and **Tests: peek**.
- **Run:** the **Run** button, or `Ctrl+Alt+R` from anywhere (it runs the tests of the shown space). **Run failed (n)** runs only the tests that failed. **Stop** ends a run.
- **Watch:** the **Watch** toggle runs again when you save a source file (not logs, caches, `vendor`, `node_modules` and the like), a second and a half after the last change: first the failed tests, and once they pass the whole suite, to catch what the change broke elsewhere. It is per project and stays on until you turn it off.
- **Read the result:** the header counts passed ✓, failed ✗ and skipped ⊘. The list opens the groups that failed; **Failed / All** switches between failures and everything, and the filter narrows by name.
- **A failure:** click it for its message, its location and the code around it. Then:
  - **Send to agent** types it into the agent of this space (or lets you pick one);
  - **Run this test** runs only that test; ▶ on a group runs only that group;
  - **Open in editor** opens `file:line` (VS Code by default, see ⚙);
  - **Copy** copies the same text the agent would get.
- **Several failures:** with nothing selected, **Send N failures to agent** hands them all over (up to 10).
- **Output:** the **Output** tab shows what the test command printed.
- **History:** the **History** tab lists the last 20 runs and the flaky tests: a test is flaky when, in its last 10 runs, it went from passing to failing and back. Flaky tests carry a small "flaky" mark in the list.
- **Badge:** a tab holding the panel, while it is still named "Tests", is renamed to show its space's last result: `Tests ✗ 2`, `Tests ✓`, or `Tests ▶` while running. Rename the tab yourself and it is left alone. Layouts and other mods can read the same status from `shared("tests.status")`, keyed by project folder.
- **Keyboard** (click a test, or move onto the pane, to give the panel the keyboard):

  | Key | Does |
  |---|---|
  | `↑` `↓` or `k` `j` | previous / next listed test |
  | `Enter` | run the selected test |
  | `r` / `f` | run all / run the failed ones |
  | `w` | watch mode on or off |
  | `h` | history |
  | `s` | send the selected failure (or all of them) to the agent |
  | `o` / `c` | open in the editor / copy |
  | `/` | filter |
  | `Esc` | clear the selection |

  The palette has the same as commands (`tests.run`, `tests.rerun-failed`, `tests.toggle-watch`, `tests.history`, `tests.next-failure`, `tests.prev-failure`), to bind in `keys.json`.

## Telling it how to run your tests

It looks at the project folder, in this order:

| Found | Runs |
|---|---|
| `.herdr/tests.json` | your command (below) |
| `artisan` | `php artisan test --log-junit <report>` |
| `vendor/bin/pest` | `php vendor/bin/pest --log-junit <report>` |
| `phpunit.xml` or `phpunit.xml.dist` | `php vendor/bin/phpunit --log-junit <report>` |
| `vitest` in `package.json` | `npx vitest run --reporter=default --reporter=junit --outputFile.junit=<report>` |
| `jest` and `jest-junit` in `package.json` | Jest with the default and jest-junit reporters (a small `node -e` wrapper sets `JEST_JUNIT_OUTPUT_FILE`) |
| `node --test` in `package.json`'s `test` script | `node --test` with the spec and junit reporters |
| `pytest.ini`, `conftest.py`, or pytest config in `pyproject.toml` / `setup.cfg` / `tox.ini` | `python -m pytest --junitxml=<report>` |
| `go.mod` | `gotestsum --junitfile <report> --format testname -- ./...` ([gotestsum](https://github.com/gotestyourself/gotestsum): `go install gotest.tools/gotestsum@latest`) |

For anything else, or to change the command, commit a `.herdr/tests.json` so the whole team gets it:

```json
{
  "command": ["make", "test-junit", "JUNIT={report}"],
  "filter": ["ONLY={name_regex}"]
}
```

- `command` is an argument list (no shell). `{report}` is where it must write the JUnit XML.
- `filter` (optional) is added to run one test or one group. It can use `{name}`, `{name_regex}`, `{group}`, `{group_regex}`, `{method}`, `{class}` and `{file}`. Without it, **Run this test** is off. With `{name_regex}`, **Run failed** also works: it gets an alternation of the failed names.

Just for you, the ⚙ button takes a typed command for the current project (it needs `{report}` too), and the editor command for `file:line` links: `code -g {file}:{line}` by default; e.g. `subl {file}:{line}` or `idea --line {line} {file}`.

## What it touches

- It **runs programs**: your test command (through `hc run`), `hc` itself, and your editor.
- It **reads files outside its folder**: the project's runner files (the list above), the JUnit report and the source file of a failure (for the lines around it). In watch mode it is told when files under the project change.
- It **writes** only the JUnit reports, under `~/.config/herdr-app/data/tests/reports/` (deleted after reading; `/tmp` on a remote machine), and its own `localStorage` (last result, history and settings per project).
- It **renames** the tabs it shows in, only while they are named "Tests" or "Tests" plus its status, and **shares** `tests.status` with other mods.
- No network access, no credentials.

## Developing

```bash
npm test               # parser, runner detection, watch filter and history, with node:test
npm run install-mod    # then herdr-app check ~/.config/herdr-app/mods/tests
```

`examples/demo` is a small project with two failing tests, to try the panel on. `RECIPE.md` describes the mod well enough to rebuild it from scratch.

## License

MIT
