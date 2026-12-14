// Watch mode: which changed files should run the tests again. Pure, so
// `npm test` checks it. Herdr's watchFolder reports every change under the
// project on Windows and macOS, ignored folders included, and a test run
// writes logs and caches there: only source files outside generated folders
// count, or every run would start the next one.

const SKIPPED_DIRS = new Set([
  ".git", ".hg", ".svn", ".herdr", ".idea", ".vscode",
  "node_modules", "vendor", "storage", "bootstrap", "public", "dist", "build", "out", "coverage", "target", "tmp", "temp",
  "__pycache__", ".pytest_cache", ".mypy_cache", ".venv", "venv", ".tox", ".next", ".nuxt", ".turbo", ".cache",
  ".phpunit.cache",
]);

const SOURCE_EXTENSIONS = new Set([
  "php", "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte",
  "py", "go", "rs", "rb", "java", "kt", "cs", "json", "xml", "yml", "yaml", "toml", "sql", "twig", "blade",
]);

// Windows reports changes as extended-length paths: \\?\D:\x, or \\?\UNC\server\share.
const slash = (p) => String(p ?? "")
  .replace(/^[\\/]{2}\?[\\/](UNC[\\/])?/i, (_m, unc) => (unc ? "//" : ""))
  .replace(/\\/g, "/").replace(/\/+$/, "");

// True when a change at `path` (absolute) inside `root` should start a run.
// The root itself means "something changed, refresh everything": it counts.
export function isWatchedChange(path, root) {
  const file = slash(path);
  const base = slash(root);
  if (file.toLowerCase() === base.toLowerCase()) return true;
  if (!file.toLowerCase().startsWith(base.toLowerCase() + "/")) return false;
  const parts = file.slice(base.length + 1).split("/");
  const name = parts.pop();
  if (parts.some((dir) => SKIPPED_DIRS.has(dir.toLowerCase()))) return false;
  if (/\.(log|tmp|swp|bak)$|~$|^\.#|\.result\.cache$/i.test(name)) return false;
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  return Boolean(ext && SOURCE_EXTENSIONS.has(ext));
}

// The changes of one watch batch that count.
export const watchedChanges = (paths, root) => (paths ?? []).filter((p) => isWatchedChange(p, root));
