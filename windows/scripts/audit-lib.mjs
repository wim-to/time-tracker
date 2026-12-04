// Decides whether the result of `npm audit --json` lets CI pass. Plain logic, no npm and no
// network, so it is unit tested in audit-lib.test.mjs. Used by audit.mjs.
//
// The rule: every high or critical advisory anywhere in the dependency tree fails the check,
// unless its advisory id (GHSA-…) is on the list of exceptions. An exception that no longer
// matches anything is reported as stale: a warning, not a failure, because it is no risk and
// would otherwise turn unrelated pull requests red.

const BLOCKING = new Set(['high', 'critical']);

/** "GHSA-xxxx-xxxx-xxxx" from an advisory URL, or null. */
export function advisoryId(url) {
  const match = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(url || '');
  return match ? match[0] : null;
}

/** Every high or critical advisory in an `npm audit --json` report: [{ id, package, severity, title, url }]. */
export function blockingAdvisories(report) {
  const found = new Map();
  for (const [name, vulnerability] of Object.entries(report?.vulnerabilities || {})) {
    for (const via of vulnerability.via || []) {
      // A string names another package in the report; that package's own entry holds the advisory.
      if (typeof via !== 'object' || !via || !BLOCKING.has(via.severity)) continue;
      // An advisory without a GHSA id can't be excepted; its URL (or number) identifies it.
      const id = advisoryId(via.url) || via.url || String(via.source);
      const key = `${via.name || name} ${id}`;
      if (!found.has(key)) {
        found.set(key, { id, package: via.name || name, severity: via.severity, title: via.title || '', url: via.url || '' });
      }
    }
  }
  return [...found.values()];
}

/**
 * exceptions: [{ package, ids: [GHSA ids], reason, until }].
 * Returns { ok, failures: advisories that block, excepted: advisories let through,
 * stale: [{ package, id }] exceptions that match nothing }. Only failures make ok false.
 */
export function evaluateAudit(report, exceptions = []) {
  const allowed = new Set();
  for (const exception of exceptions) {
    for (const id of exception.ids || []) allowed.add(`${exception.package} ${id}`);
  }
  const failures = [];
  const excepted = [];
  const used = new Set();
  for (const advisory of blockingAdvisories(report)) {
    const key = `${advisory.package} ${advisory.id}`;
    if (allowed.has(key)) {
      used.add(key);
      excepted.push(advisory);
    } else {
      failures.push(advisory);
    }
  }
  const stale = [];
  for (const exception of exceptions) {
    for (const id of exception.ids || []) {
      if (!used.has(`${exception.package} ${id}`)) stale.push({ package: exception.package, id });
    }
  }
  return { ok: failures.length === 0, failures, excepted, stale };
}

/**
 * The GitHub Actions warning for stale exceptions (shown on the run and the pull request), or
 * null when there are none. `file` is where the list lives.
 */
export function staleWarning(stale, file) {
  if (!stale?.length) return null;
  const ids = stale.map((s) => `${s.package} ${s.id}`).join(', ');
  return `::warning title=Audit exception no longer needed::Remove from ${file}: ${ids}`;
}
