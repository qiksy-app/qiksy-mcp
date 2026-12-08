/**
 * WHERE A TOOL MAY WRITE, AND WHAT IT MAY NOT OVERWRITE.
 *
 * Every verb that saves a file (`out`, `draw`, `path`, `sheet`) takes the path from the agent, and
 * the agent takes it from a page it was reading. Left as `resolve(out)`, that is a write anywhere
 * the user can write — `~/.ssh/config`, a shell profile, a file in another repository — chosen by
 * text that may have come from a web page. Raised in the Hermes catalog review (08.12.2026), and
 * right: a QA tool has no business writing outside the places it files its own output.
 *
 * So a path is accepted only inside one of the OUTPUT ROOTS:
 *   · the project's reports folder (`<project>/qiksy-reports/`, or QIKSY_REPORTS_DIR),
 *   · `~/.qiksy/`, where this server keeps everything else of its own,
 *   · any folder the person listed in QIKSY_OUT_DIRS (separated like PATH) — the deliberate way to
 *     add a scratch folder, set in the agent config by a human, never by a tool call.
 * A relative path is taken inside the first root, unless it already names a place inside one
 * relative to the working directory (`qiksy-reports/x.html` from the project means what it says).
 * Absolute paths and `..` are fine as long as they END inside a root; symlinks are judged by where
 * they really point, so a link inside the reports folder cannot lead out of it.
 *
 * And an existing file is overwritten only if THIS SERVER wrote it: the ledger in
 * `~/.qiksy/written-files.json` remembers what we created, so re-filing a report under the same
 * name works and clobbering somebody's file does not.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { reportsDir } from './reports.mjs';

const LEDGER_CAP = 2000;

/** The real location of a path that may not exist yet: realpath of the nearest existing ancestor. */
function realish(p) {
  let head = p;
  const tail = [];
  while (!existsSync(head)) {
    const up = dirname(head);
    if (up === head) break;
    tail.unshift(head.slice(up.length + (up.endsWith(sep) ? 0 : 1)));
    head = up;
  }
  let real = head;
  try {
    real = realpathSync(head);
  } catch {
    /* keep the lexical path */
  }
  return tail.length ? join(real, ...tail) : real;
}

const inside = (root, p) => {
  const rel = relative(root, p);
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel));
};

export function outRoots({ cwd = process.cwd(), env = process.env, home = homedir() } = {}) {
  const roots = [];
  const rd = reportsDir({ cwd, env, home });
  if (rd) roots.push(resolve(rd));
  roots.push(join(home, '.qiksy'));
  for (const extra of String(env.QIKSY_OUT_DIRS || '').split(delimiter)) {
    if (extra.trim()) roots.push(resolve(cwd, extra.trim()));
  }
  return [...new Set(roots)];
}

function ledgerFile(home) {
  return join(home, '.qiksy', 'written-files.json');
}

function readLedger(home) {
  try {
    const list = JSON.parse(readFileSync(ledgerFile(home), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Decide where `asked` may be written. Returns { ok: true, path } or { ok: false, error, roots }.
 * Pure apart from reading the filesystem, so the stand can drive it with a fake home.
 */
export function confineOut(asked, { cwd = process.cwd(), env = process.env, home = homedir() } = {}) {
  const roots = outRoots({ cwd, env, home });
  const raw = String(asked ?? '').trim();
  if (!raw) return { ok: false, error: 'empty path', roots };
  const realRoots = roots.map(realish);
  const fits = (p) => realRoots.some((r) => inside(r, realish(p)));

  let full;
  if (isAbsolute(raw)) full = resolve(raw);
  else {
    const fromCwd = resolve(cwd, raw);
    full = fits(fromCwd) ? fromCwd : resolve(roots[0], raw);
  }
  if (!fits(full)) {
    return {
      ok: false,
      error: `refused to write ${full}: files are saved only inside ${roots.join(' or ')}. Give a name or a path inside one of them, or (a human, in the agent config) add a folder to QIKSY_OUT_DIRS.`,
      roots,
    };
  }
  return { ok: true, path: full };
}

/** Refuse to replace a file this server did not create. */
export function mayOverwrite(path, { home = homedir() } = {}) {
  if (!existsSync(path)) return true;
  const real = realish(path);
  return readLedger(home).some((p) => p === path || p === real);
}

export function remember(path, { home = homedir() } = {}) {
  try {
    const list = readLedger(home).filter((p) => p !== path);
    list.push(path);
    const file = ledgerFile(home);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(list.slice(-LEDGER_CAP)), { mode: 0o600 });
  } catch {
    /* a ledger we cannot write only means a later re-save is refused, never a write elsewhere */
  }
}

/**
 * The one way a tool writes a file: confine, check for a foreign file, create the folder, write,
 * remember. Throws with a message meant for the agent when the path is refused.
 */
export function writeOut(asked, data, opts = {}) {
  const c = confineOut(asked, opts);
  if (!c.ok) throw new Error(c.error);
  return writeConfined(c.path, data, opts);
}

/** For a sidecar derived from an already-confined path (map.json beside a PNG). */
export function writeConfined(path, data, { home = homedir(), ...rest } = {}) {
  const c = confineOut(path, { home, ...rest });
  if (!c.ok) throw new Error(c.error);
  if (!mayOverwrite(c.path, { home })) {
    throw new Error(`refused to overwrite ${c.path}: a file is already there and this server did not create it. Choose another name.`);
  }
  mkdirSync(dirname(c.path), { recursive: true });
  writeFileSync(c.path, data, typeof data === 'string' ? 'utf8' : undefined);
  remember(c.path, { home });
  return c.path;
}
