import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getSample, runProjectTool, validateProject, workingDays, dateValue } from '../lib/project.mjs';

test('healthy control has six tasks and independently calculated progress', () => {
  const result = runProjectTool('baseline');
  assert.equal(result.status, 'PASS'); assert.equal(result.taskCount, 6);
  assert.deepEqual(result.findings, []);
  // 2*1 + 3*.6 + 4*.25 + 4*0 + 1*0 = 4.8 of 14 calendar days.
  assert.ok(Math.abs(result.completion - 4.8 / 14) < 1e-10);
  assert.equal(result.chart.start, '2026-12-07'); assert.equal(result.chart.finish, '2026-12-22');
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
test('validation rejects duplicates, invalid hierarchy, out-of-bounds progress, and cycles', () => {
  const sample = getSample('baseline');
  sample.tasks[1].dependsOn = ['T-03']; sample.tasks[2].progress = 1.2;
  sample.tasks[5].parentId = null; sample.tasks.push({ ...sample.tasks[1] });
  const rules = new Set(validateProject(sample).findings.map(f => f.rule));
  for (const rule of ['DEPENDENCY_CYCLE', 'PROGRESS', 'PARENT', 'DUPLICATE_ID']) assert.ok(rules.has(rule), rule);
});
test('empty, malformed rows, and malformed dependency lists do not produce false passes', () => {
  assert.equal(validateProject({ tasks: [] }).status, 'REVIEW');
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


test('dependencies permit the predecessor finish date and later, but reject an earlier start', () => {
  const project = getSample('baseline');
  for (const [start, errors] of [['2026-12-08', 0], ['2026-12-09', 0], ['2026-12-07', 1]]) {
    project.tasks[2].start = start;
    const findings = validateProject(project).findings.filter(f => f.rule === 'FS_DEPENDENCY' && f.taskId === 'T-02');
    assert.equal(findings.length, errors); if (errors) assert.match(findings[0].message, /on or after.*12\/08\/2026/);
  }
  project.tasks.push({ ...project.tasks[0], id: 'M-SECOND', reportingDate: '2026-12-08', dependsOn: ['T-01'] });
  assert.ok(!validateProject(project).findings.some(f => f.rule === 'FS_DEPENDENCY' && f.taskId === 'M-SECOND'));
  project.tasks.at(-1).reportingDate = '2026-12-07';
  assert.equal(validateProject(project).findings.find(f => f.rule === 'FS_DEPENDENCY' && f.taskId === 'M-SECOND').field, 'reportingDate');
});
