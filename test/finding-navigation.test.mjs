import test from 'node:test';
import assert from 'node:assert/strict';
import { getSample, validateProject, itemBatchErrors } from '../lib/project.mjs';
import { findingTarget, builderFindingTargets, EDITOR_FIELDS } from '../lib/finding-navigation.mjs';

test('actual dependency errors and owner warnings resolve to their editable fields', () => {
  const project = getSample('dependency-error');
  const targets = validateProject(project).findings.map(f => ({ rule: f.rule, ...findingTarget(project, f) }));
  assert.deepEqual(targets, [
    { rule: 'OWNER', view: 'editor', itemId: 'T-04', field: 'owner' },
    { rule: 'FS_DEPENDENCY', view: 'editor', itemId: 'T-03', field: 'start' },
    { rule: 'MISSING_DEPENDENCY', view: 'editor', itemId: 'T-05', field: 'dependsOn' }
  ]);
  for (const t of targets) assert.ok(EDITOR_FIELDS[t.field]);
});

test('missing milestone dates lead to the milestone, not its child parent dropdown', () => {
  const project = getSample('baseline'); project.tasks[0].reportingDate = '';
  const findings = validateProject(project).findings;
  for (const f of findings.filter(f => ['REPORTING_DATE', 'MILESTONE_DATE_REQUIRED'].includes(f.rule))) {
    assert.deepEqual(findingTarget(project, f), { view: 'editor', itemId: 'M-01', field: 'reportingDate' });
  }
});

test('empty project and milestone findings open correctly placed Add Item forms', () => {
  const empty = { tasks: [] };
  assert.deepEqual(findingTarget(empty, validateProject(empty).findings[0]), { view: 'add', level: 'milestone', parentId: null, field: 'title' });
  const project = getSample('baseline'); project.tasks = [project.tasks[0]];
  const finding = validateProject(project).findings.find(f => f.rule === 'EMPTY_MILESTONE');
  assert.deepEqual(findingTarget(project, finding), { view: 'add', level: 'task', parentId: 'M-01', field: 'title' });
  project.tasks[0].reportingDate = '';
  const undated = findingTarget(project, finding); assert.equal(undated.view, 'editor'); assert.equal(undated.field, 'reportingDate');
});

test('a deadline error on a calculated task opens the offending subtask date', () => {
  const project = getSample('baseline'); project.tasks = project.tasks.slice(0, 2);
  project.tasks.push({ ...project.tasks[1], id: 'S-LATE', type: 'subtask', parentId: 'T-01', start: '2026-12-21', finish: '2026-12-23' });
  const finding = validateProject(project).findings.find(f => f.rule === 'MILESTONE_DEADLINE' && f.taskId === 'T-01');
  assert.ok(finding);
  const target = findingTarget(project, finding);
  assert.equal(target.view, 'editor'); assert.equal(target.itemId, 'S-LATE'); assert.equal(target.field, 'finish'); assert.match(target.message, /calculated/);
});

test('a calculated successor start opens the earliest leaf work supplying that start', () => {
  const project = getSample('baseline');
  project.tasks.push({ ...project.tasks[2], id: 'S-EARLY', type: 'subtask', parentId: 'T-02', start: '2026-12-07', finish: '2026-12-10', dependsOn: [] });
  const finding = validateProject(project).findings.find(f => f.rule === 'FS_DEPENDENCY' && f.taskId === 'T-02');
  assert.ok(finding);
  const target = findingTarget(project, finding); assert.equal(target.itemId, 'S-EARLY'); assert.equal(target.field, 'start');
});

test('CSV identifier repair highlights matching records and handles missing IDs without false editing', () => {
  const project = getSample('baseline'); project.tasks.push({ ...project.tasks[1] });
  const duplicate = validateProject(project).findings.find(f => f.rule === 'DUPLICATE_ID');
  const target = findingTarget(project, duplicate); assert.equal(target.view, 'register'); assert.deepEqual(target.itemIds, ['T-01']); assert.match(target.message, /CSV/);
  project.tasks[1].id = '';
  const missing = validateProject(project).findings.find(f => f.rule === 'TASK_ID');
  assert.ok(findingTarget(project, missing).itemIds.includes(''));
});

test('stale findings and register-level issues lead to file controls without opening a different item', () => {
  const project = getSample('baseline');
  assert.equal(findingTarget(project, { taskId: 'REMOVED', rule: 'TITLE', field: 'title' }).view, 'files');
  assert.equal(findingTarget(project, { taskId: null, rule: 'REGISTER' }).view, 'files');
});


test('progress findings lead to register controls, including child progress for summaries', () => {
  const project = getSample('baseline'); project.tasks[1].progress = null;
  const finding = validateProject(project).findings.find(f => f.rule === 'PROGRESS');
  const target = findingTarget(project, finding);
  assert.equal(target.view, 'register'); assert.deepEqual(target.itemIds, ['T-01']); assert.equal(target.field, 'progress');
  const summary = findingTarget(project, { taskId: 'M-01', field: 'progress', rule: 'PROGRESS' });
  assert.equal(summary.view, 'register'); assert.equal(summary.field, 'progress'); assert.ok(summary.itemIds.some(id => id !== 'M-01'));
});


test('builder dependency errors on hidden summary dates target the earliest visible child date', () => {
  const project = getSample('baseline');
  const parent = { ...project.tasks[2], id: 'NEW-T', title: 'Calculated task', start: '', finish: '', dependsOn: ['T-05'] };
  const later = { ...project.tasks[3], id: 'S-LATER', title: 'Later child', type: 'subtask', parentId: parent.id, start: '2026-12-15', finish: '2026-12-15', dependsOn: [] };
  const earlier = { ...later, id: 'S-EARLIER', title: 'Earlier child', start: '2026-12-14', finish: '2026-12-14' };
  const items = [parent, later, earlier], errors = itemBatchErrors(project, items); assert.ok(errors[parent.id].start);
  const targets = builderFindingTargets({ ...project, tasks: [...project.tasks, ...items] }, errors);
  assert.equal(targets.length, 1); assert.equal(targets[0].itemId, earlier.id); assert.equal(targets[0].field, 'start'); assert.match(targets[0].message, /12\/22\/2026/); assert.match(targets[0].message, /calculated for \(Task /); assert.match(targets[0].label, /Earlier child/);
});

test('builder errors on calculated finish dates lead to the latest offending child', () => {
  const project = getSample('baseline'), parent = { ...project.tasks[1], id: 'NEW-T', start: '', finish: '', dependsOn: [] };
  const child = { ...parent, id: 'NEW-S', type: 'subtask', parentId: parent.id, start: '2026-12-21', finish: '2026-12-23' };
  const items = [parent, child], targets = builderFindingTargets({ ...project, tasks: [...project.tasks, ...items] }, itemBatchErrors(project, items));
  assert.ok(targets.length >= 2); assert.ok(targets.every(t => t.itemId === child.id && t.field === 'finish'));
});

test('an existing milestone with no reporting date is identified instead of an absent parent field', () => {
  const project = getSample('baseline'); project.tasks[0].reportingDate = '';
  const child = { ...project.tasks[1], id: 'NEW-T', dependsOn: [] }, errors = itemBatchErrors(project, [child]);
  const targets = builderFindingTargets({ ...project, tasks: [...project.tasks, child] }, errors);
  assert.equal(targets[0].itemId, 'M-01'); assert.equal(targets[0].field, 'reportingDate'); assert.match(targets[0].message, /in the register, or select a milestone/);
});

test('builder error destinations preserve unknown fields and stale item messages for visible fallbacks', () => {
  const project = getSample('baseline');
  const targets = builderFindingTargets(project, { 'T-01': { unsupported: 'Review this section.' }, REMOVED: { id: 'Reopen the form.' } });
  assert.equal(targets.length, 2); assert.equal(targets[0].field, 'unsupported'); assert.equal(targets[0].message, 'Review this section.'); assert.equal(targets[1].itemId, 'REMOVED'); assert.equal(targets[1].message, 'Reopen the form.');
});


test('pre-existing completion dependency findings navigate to register progress controls', () => {
  const project = getSample('baseline'); project.tasks.find(t => t.id === 'T-03').progress = 1;
  const finding = validateProject(project).findings.find(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === 'T-03'), target = findingTarget(project, finding);
  assert.equal(target.view, 'register'); assert.equal(target.field, 'progress'); assert.deepEqual(target.itemIds, ['T-03']);
});
