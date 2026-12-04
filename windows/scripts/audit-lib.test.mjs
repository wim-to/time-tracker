import test from 'node:test';
import assert from 'node:assert/strict';
import { advisoryId, blockingAdvisories, evaluateAudit, staleWarning } from './audit-lib.mjs';

const advisory = (name, id, severity) => ({
  source: 1,
  name,
  title: `${name} problem`,
  url: `https://github.com/advisories/${id}`,
  severity,
  range: '<9',
});

const TAR_KNOWN = 'GHSA-aaaa-bbbb-cccc';
const TAR_NEW = 'GHSA-dddd-eeee-ffff';
const exceptions = [{ package: 'tar', ids: [TAR_KNOWN], reason: 'no fix that fits', until: 'tar 8 is accepted' }];

const report = (vulnerabilities) => ({ auditReportVersion: 2, vulnerabilities });
const moderateOnly = {
  minimatch: { name: 'minimatch', severity: 'moderate', via: [advisory('minimatch', 'GHSA-1111-2222-3333', 'moderate')] },
  'app-builder-lib': { name: 'app-builder-lib', severity: 'moderate', via: ['minimatch'] },
};
const knownTar = { tar: { name: 'tar', severity: 'high', via: [advisory('tar', TAR_KNOWN, 'high')] } };

test('advisoryId reads the GHSA id from an advisory URL', () => {
  assert.equal(advisoryId('https://github.com/advisories/GHSA-25mm-r35j-6hgm'), 'GHSA-25mm-r35j-6hgm');
  assert.equal(advisoryId('https://example.com/1234'), null);
  assert.equal(advisoryId(undefined), null);
});

test('only moderate findings: the check passes', () => {
  const result = evaluateAudit(report(moderateOnly), []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test('a new high finding fails the check', () => {
  const result = evaluateAudit(
    report({ ...moderateOnly, electron: { name: 'electron', severity: 'high', via: [advisory('electron', 'GHSA-9999-8888-7777', 'high')] } }),
    []
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures.map((f) => `${f.package} ${f.id} ${f.severity}`), ['electron GHSA-9999-8888-7777 high']);
});

test('a critical finding fails the check', () => {
  const result = evaluateAudit(
    report({ 'cross-spawn': { name: 'cross-spawn', severity: 'critical', via: [advisory('cross-spawn', 'GHSA-9999-8888-7777', 'critical')] } }),
    []
  );
  assert.equal(result.ok, false);
});

test('the excepted advisory passes, and is reported as excepted', () => {
  const result = evaluateAudit(report({ ...moderateOnly, ...knownTar }), exceptions);
  assert.equal(result.ok, true);
  assert.deepEqual(result.excepted.map((e) => e.id), [TAR_KNOWN]);
  assert.deepEqual(result.stale, []);
});

test('another advisory for the same package still fails', () => {
  const result = evaluateAudit(
    report({ tar: { name: 'tar', severity: 'high', via: [advisory('tar', TAR_KNOWN, 'high'), advisory('tar', TAR_NEW, 'high')] } }),
    exceptions
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures.map((f) => f.id), [TAR_NEW]);
});

test('the same advisory id in another package is not excepted', () => {
  const result = evaluateAudit(
    report({ ...knownTar, other: { name: 'other', severity: 'high', via: [advisory('other', TAR_KNOWN, 'high')] } }),
    exceptions
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures.map((f) => f.package), ['other']);
});

test('an exception that matches nothing any more is reported as stale, and does not fail the check', () => {
  const result = evaluateAudit(report(moderateOnly), exceptions);
  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.stale, [{ package: 'tar', id: TAR_KNOWN }]);
});

test('a stale exception does not hide a new high finding', () => {
  const result = evaluateAudit(
    report({ electron: { name: 'electron', severity: 'high', via: [advisory('electron', 'GHSA-9999-8888-7777', 'high')] } }),
    exceptions
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures.map((f) => f.package), ['electron']);
  assert.deepEqual(result.stale, [{ package: 'tar', id: TAR_KNOWN }]);
});

test('an excepted advisory that dropped to moderate counts as stale', () => {
  const result = evaluateAudit(
    report({ tar: { name: 'tar', severity: 'moderate', via: [advisory('tar', TAR_KNOWN, 'moderate')] } }),
    exceptions
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.stale, [{ package: 'tar', id: TAR_KNOWN }]);
});

test('staleWarning is a GitHub warning that names the file and the ids, or nothing', () => {
  assert.equal(
    staleWarning([{ package: 'tar', id: TAR_KNOWN }, { package: 'tar', id: TAR_NEW }], 'windows/scripts/audit.mjs'),
    `::warning title=Audit exception no longer needed::Remove from windows/scripts/audit.mjs: tar ${TAR_KNOWN}, tar ${TAR_NEW}`
  );
  assert.equal(staleWarning([], 'windows/scripts/audit.mjs'), null);
});

test('a package that is only affected through another one is counted once, at the source', () => {
  const found = blockingAdvisories(
    report({ ...knownTar, 'app-builder-lib': { name: 'app-builder-lib', severity: 'high', via: ['tar'] } })
  );
  assert.deepEqual(found.map((f) => `${f.package} ${f.id}`), [`tar ${TAR_KNOWN}`]);
});

test('a moderate advisory of an excepted package needs no exception', () => {
  const result = evaluateAudit(
    report({ tar: { name: 'tar', severity: 'high', via: [advisory('tar', TAR_KNOWN, 'high'), advisory('tar', 'GHSA-1111-2222-3333', 'moderate')] } }),
    exceptions
  );
  assert.equal(result.ok, true);
});

test('an empty report passes', () => {
  assert.equal(evaluateAudit(report({}), []).ok, true);
  assert.equal(evaluateAudit({}, []).ok, true);
});
