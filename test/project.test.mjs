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


test('100% progress requires completed predecessors while partial progress remains allowed', () => {
  const project = getSample('baseline'), successor = project.tasks.find(t => t.id === 'T-03'); successor.progress = 1;
  let finding = validateProject(project).findings.find(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === successor.id); assert.equal(finding.field, 'progress'); assert.match(finding.message, /Design the prototype.*60% complete/);
  successor.progress = .99; assert.ok(!validateProject(project).findings.some(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === successor.id));
  successor.progress = 1; project.tasks.find(t => t.id === 'T-02').progress = 1; assert.equal(validateProject(project).errors, 0);
  successor.dependsOn = ['MISSING']; finding = validateProject(project).findings.find(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === successor.id); assert.match(finding.message, /MISSING.*missing predecessor/);
});

test('completion follows transitive prerequisites and cannot bypass a dependency cycle', () => {
  const project = getSample('baseline'); project.tasks.find(t => t.id === 'T-01').progress = 0; project.tasks.find(t => t.id === 'T-02').progress = 1; project.tasks.find(t => t.id === 'T-03').progress = 1;
  const finding = validateProject(project).findings.find(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === 'T-03'); assert.match(finding.message, /Confirm scope/);
  project.tasks.find(t => t.id === 'T-01').progress = 1; assert.ok(!validateProject(project).findings.some(f => f.rule === 'COMPLETION_DEPENDENCY'));
  project.tasks.find(t => t.id === 'T-01').dependsOn = ['T-03']; const result = validateProject(project); assert.ok(result.findings.some(f => f.rule === 'DEPENDENCY_CYCLE')); assert.ok(result.findings.some(f => f.rule === 'COMPLETION_DEPENDENCY' && /dependency cycle/.test(f.message)));
});

test('completion honors inherited milestone dependencies and requires all prerequisite child work', () => {
  const sample = getSample('baseline'), goal = sample.tasks[0], predecessor = { ...sample.tasks[1], progress: 0 };
  const second = { ...goal, id: 'M-SECOND', title: 'Dependent milestone', dependsOn: [predecessor.id] }, child = { ...sample.tasks[1], id: 'T-CHILD', parentId: second.id, start: '2026-12-20', finish: '2026-12-20', progress: 1 };
  const project = { ...sample, tasks: [goal, predecessor, second, child] };
  assert.ok(validateProject(project).findings.some(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === child.id));
  predecessor.progress = 1; assert.equal(validateProject(project).errors, 0);
  const unfinished = { ...child, id: 'T-UNFINISHED', start: '2026-12-21', finish: '2026-12-21', progress: 0 }, successor = { ...child, id: 'T-AFTER', parentId: goal.id, start: '2026-12-22', finish: '2026-12-22', dependsOn: [second.id] }; project.tasks.push(unfinished, successor);
  assert.match(validateProject(project).findings.find(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === successor.id).message, /Dependent milestone.*child work incomplete/);
  unfinished.progress = 1; assert.equal(validateProject(project).errors, 0);
});
