import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getSample, runProjectTool, validateProject, workingDays, dateValue } from '../lib/project.mjs';

test('healthy control has six tasks and independently calculated progress', () => {
  const result = runProjectTool('baseline');
  assert.equal(result.status, 'PASS'); assert.equal(result.taskCount, 6);
  assert.deepEqual(result.findings, []);
  // 2*1 + 3*.6 + 4*.25 + 2*0 + 1*0 = 4.8 of 12 planned work days.
  assert.ok(Math.abs(result.completion - 0.4) < 1e-10);
  assert.equal(result.chart.start, '2026-12-07'); assert.equal(result.chart.finish, '2026-12-23');
});
test('deliberate defects produce exact rule/task pairs', () => {
  const result = runProjectTool('dependency-error');
  assert.equal(result.status, 'FAIL'); assert.equal(result.errors, 2); assert.equal(result.warnings, 1);
  assert.deepEqual(result.findings.map(f => `${f.rule}:${f.taskId}`).sort(), ['FS_DEPENDENCY:T-03', 'MISSING_DEPENDENCY:T-05', 'OWNER:T-04']);
});
test('calendar calculations reject rolled dates and count leap/weekend boundaries', () => {
  assert.equal(dateValue('2026-02-30'), null); assert.equal(dateValue('2026-2-01'), null);
  assert.notEqual(dateValue('2028-02-29'), null);
  assert.equal(workingDays('2026-12-11', '2026-12-14'), 2);
  assert.equal(workingDays('2026-12-12', '2026-12-13'), 0);
  assert.equal(workingDays('2026-12-14', '2026-12-11'), null);
});
test('validation rejects duplicates, out-of-bounds progress, invalid milestones, and cycles', () => {
  const sample = getSample('baseline');
  sample.tasks[0].dependsOn = ['T-03']; sample.tasks[1].progress = 1.2;
  sample.tasks[5].finish = '2026-12-24'; sample.tasks.push({ ...sample.tasks[0] });
  const rules = new Set(validateProject(sample).findings.map(f => f.rule));
  for (const rule of ['DEPENDENCY_CYCLE', 'PROGRESS', 'MILESTONE', 'DUPLICATE_ID']) assert.ok(rules.has(rule), rule);
});
test('empty, malformed rows, and malformed dependency lists do not produce false passes', () => {
  assert.equal(validateProject({ tasks: [] }).status, 'FAIL');
  const sample = getSample('baseline'); sample.tasks[0].dependsOn = 7; sample.tasks.push(null);
  const result = validateProject(sample); assert.equal(result.status, 'FAIL');
  assert.ok(result.findings.some(f => f.rule === 'DEPENDENCY_LIST'));
});
test('tool is deterministic and cannot mutate its source', () => {
  const hash = () => createHash('sha256').update(JSON.stringify(getSample('baseline'))).digest('hex');
  const before = hash(), first = runProjectTool('baseline');
  first.chart.tasks[0].title = 'Changed outside';
  assert.equal(hash(), before);
  assert.deepEqual(runProjectTool('baseline'), runProjectTool('baseline'));
  assert.throws(() => runProjectTool('../../private'), /bundled/);
});
