# herdr-tests

![Tests in Herdr](preview.png)

A **Tests** panel for the [Herdr](https://herdr.dev) desktop app. It runs the test suite of the project you are looking at, lists what passed and what failed, shows each failure next to the line of code it points at, and hands a failure to your coding agent with one click.

- **Any runner that writes JUnit XML.** It finds Laravel (`php artisan test`), Pest, PHPUnit, Vitest, `node --test` and pytest on its own; anything else works with one line of config.
- **Follows the shown space.** Switch spaces and the panel switches projects, keeping each project's last result.
- **Runs in a herdr-core terminal.** A long suite keeps going if the panel reloads, can be stopped, and its output is one click away.
- **Failures you can act on.** Each one shows its message, its `file:line` (opens in your editor) and the lines around it. **Send to agent** types the failure into the space's agent, with the command that runs just that test.
- **One test or one group.** Run a single test or a whole class again; the result merges into the last full run.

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
- **Run:** the **Run** button, or `Ctrl+Alt+R` from anywhere (it runs the tests of the shown space). **Stop** ends a run.
- **Read the result:** the header counts passed ✓, failed ✗ and skipped ⊘. The list opens the groups that failed; **Failed / All** switches between failures and everything, and the filter narrows by name.
- **A failure:** click it for its message, its location and the code around it. Then:
  - **Send to agent** types it into the agent of this space (or lets you pick one);
  - **Run this test** runs only that test; ▶ on a group runs only that group;
  - **Open in editor** opens `file:line` (VS Code by default, see ⚙);
  - **Copy** copies the same text the agent would get.
- **Several failures:** with nothing selected, **Send N failures to agent** hands them all over (up to 10).
- **Keyboard:** the palette's **Tests: next failure** / **previous failure** and **run the failed one again** can be bound in `keys.json` (`tests.next-failure`, `tests.prev-failure`, `tests.rerun-failed`).
- **Output:** the **Output** tab shows what the test command printed.

## Telling it how to run your tests

It looks at the project folder, in this order:

| Found | Runs |
|---|---|
| `.herdr/tests.json` | your command (below) |
| `artisan` | `php artisan test --log-junit <report>` |
| `vendor/bin/pest` | `php vendor/bin/pest --log-junit <report>` |
| `phpunit.xml` or `phpunit.xml.dist` | `php vendor/bin/phpunit --log-junit <report>` |
| `vitest` in `package.json` | `npx vitest run --reporter=default --reporter=junit --outputFile.junit=<report>` |
| `node --test` in `package.json`'s `test` script | `node --test` with the spec and junit reporters |
| `pytest.ini`, `conftest.py`, or pytest config in `pyproject.toml` / `setup.cfg` / `tox.ini` | `python -m pytest --junitxml=<report>` |

For anything else, or to change the command, commit a `.herdr/tests.json` so the whole team gets it:

```json
{
  "command": ["go-junit-test", "./...", "--out", "{report}"],
  "filter": ["--run", "{name_regex}"]
}
```

- `command` is an argument list (no shell). `{report}` is where it must write the JUnit XML.
- `filter` (optional) is added to run one test or one group. It can use `{name}`, `{name_regex}`, `{group}`, `{group_regex}`, `{method}`, `{class}` and `{file}`. Without it, **Run this test** is off.

Just for you, the ⚙ button takes a typed command for the current project (it needs `{report}` too), and the editor command for `file:line` links: `code -g {file}:{line}` by default; e.g. `subl {file}:{line}` or `idea --line {line} {file}`.

## What it touches

- It **runs programs**: your test command (through `hc run`), `hc` itself, and your editor.
- It **reads files outside its folder**: the project's runner files (the list above), the JUnit report and the source file of a failure (for the lines around it).
- It **writes** only the JUnit reports, under `~/.config/herdr-app/data/tests/reports/` (deleted after reading; `/tmp` on a remote machine), and its own `localStorage` (last result per project, your settings).
- No network access, no credentials.

## Developing

```bash
npm test               # the JUnit parser and the runner detection, with node:test
npm run install-mod    # then herdr-app check ~/.config/herdr-app/mods/tests
```

`examples/demo` is a small project with two failing tests, to try the panel on. `RECIPE.md` describes the mod well enough to rebuild it from scratch.

## License

MIT
