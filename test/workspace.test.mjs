import { teamSetup } from '../lib/teams.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, writeFile, readdir, mkdir, rm, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ProjectWorkspace, FILES, parseCsv, registerCsv } from '../lib/workspace.mjs';
import { executeProjectTool, projectToolDefinitions, validateToolArguments } from '../lib/tools.mjs';
import { hierarchyProject, dependencyChoices, scopeChoices, CALENDAR } from '../lib/hierarchy.mjs';
import { validateProject } from '../lib/project.mjs';
import { ganttSvg } from '../lib/gantt.mjs';

async function fixture(t, sampleId = null) {
  const parent = await mkdtemp(path.join(tmpdir(), 'ea-workspace-test-'));
  t.after(async () => { if (path.dirname(path.resolve(parent)) !== path.resolve(tmpdir()) || !path.basename(parent).startsWith('ea-workspace-test-')) throw Error('Refusing cleanup outside this test folder.'); await rm(parent, { recursive: true, force: true }); });
  const workspace = new ProjectWorkspace();
  const state = await workspace.create(parent, { name: 'File Workflow Test', description: 'Synthetic test data', sampleId });
  return { parent, workspace, state, file: key => path.join(state.folder, FILES[key]) };
}
const milestone = { id: 'M-ROOT', title: 'Deliver the result', owner: 'Sample owner', type: 'milestone', parentId: null, reportingDate: '2027-01-31', start: '', finish: '', progress: 0, dependsOn: [] };
const task = { id: 'T-001', title: 'Inspect the prototype', owner: 'Sample owner', type: 'task', parentId: 'M-ROOT', start: '2027-01-04', finish: '2027-01-05', progress: .25, dependsOn: [] };

test('every accepted change autosaves with backups and reopens without a project-save step', async t => {
  const f = await fixture(t); assert.deepEqual((await readdir(f.state.folder)).sort(), Object.values(FILES).sort());
  const original = await readFile(f.file('register'));
  await f.workspace.setTask('create', milestone); const saved = await f.workspace.setTask('create', task);
  assert.equal(saved.dirty, false); assert.equal(saved.autosave, true); assert.equal(saved.artifactError, null);
  const rows = parseCsv(await readFile(f.file('register'), 'utf8')); assert.deepEqual(rows.find(t => t.id === task.id), task);
  const reopened = await new ProjectWorkspace().openFile(f.file('register')); assert.equal(reopened.project.tasks[1].number, '1.1'); assert.equal(reopened.project.tasks[1].progress, .25);
  const report = JSON.parse(await readFile(f.file('validation'), 'utf8')); assert.equal(report.sourceHash, createHash('sha256').update(await readFile(f.file('register'))).digest('hex'));
  assert.match(await readFile(f.file('gantt'), 'utf8'), /Inspect the prototype/);
  const backups = await readdir(path.join(f.state.folder, 'Backups')); assert.equal(backups.length, 2);
  assert.ok((await Promise.all(backups.map(n => readFile(path.join(f.state.folder, 'Backups', n))))).some(bytes => bytes.equals(original)));
});
test('accepting an item writes the CSV immediately and rejects bad input without adding an item', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', milestone);
  const original = await readFile(f.file('register')), before = f.workspace.snapshot();
  await assert.rejects(f.workspace.saveTask('create', { ...task, finish: '2027-01-03' }), e => e.code === 'task_validation_error' && Boolean(e.fields.finish));
  await assert.rejects(f.workspace.setTask('create', { ...task, start: '', dependsOn: ['MISSING'] }), e => Boolean(e.fields.start && e.fields.dependsOn));
  assert.equal(f.workspace.snapshot().revision, before.revision); assert.equal(f.workspace.snapshot().project.tasks.length, 1); assert.deepEqual(await readFile(f.file('register')), original);
  const saved = await f.workspace.saveTask('create', task); assert.equal(saved.dirty, false);
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8'))[1].title, task.title);
});
test('weekend-only tasks retain the fixed milestone reporting date', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', milestone);
  const saved = await f.workspace.saveTask('create', { ...task, start: '2026-12-12', finish: '2026-12-13', progress: .5 });
  assert.equal(saved.result.status, 'PASS'); assert.equal(saved.result.completion, .5);
  assert.equal(saved.project.tasks[0].reportingDate, milestone.reportingDate); assert.equal(saved.project.tasks[0].finish, milestone.reportingDate);
  assert.ok(!saved.result.findings.some(f => ['WORKDAY', 'MILESTONE'].includes(f.rule)));
});
test('hierarchy numbering and rollups avoid counting a parent task twice', async t => {
  const f = await fixture(t); await f.workspace.setTask('create', milestone); await f.workspace.setTask('create', { ...task, progress: .9 });
  await f.workspace.setTask('create', { ...task, id: 'S-1', type: 'subtask', parentId: task.id, start: '2027-01-09', finish: '2027-01-10', progress: .5 });
  const s = await f.workspace.saveTask('create', { ...task, id: 'S-2', type: 'subtask', parentId: task.id, start: '2027-01-11', finish: '2027-01-11', progress: 1 });
  assert.deepEqual(s.project.tasks.map(t => t.number), ['1', '1.1', '1.1.1', '1.1.2']);
  assert.equal(s.project.tasks[0].reportingDate, milestone.reportingDate); assert.equal(s.project.tasks[1].start, '2027-01-09'); assert.equal(s.project.tasks[1].finish, '2027-01-11');
  assert.ok(Math.abs(s.result.completion - 2 / 3) < 1e-10); assert.ok(Math.abs(s.project.tasks[1].progress - 2 / 3) < 1e-10);
});
test('wrong parents and parent/child dependencies are rejected before mutation', async t => {
  const f = await fixture(t); await f.workspace.setTask('create', milestone); await f.workspace.setTask('create', task);
  await assert.rejects(f.workspace.setTask('create', { ...task, id: 'T-2', parentId: task.id }), e => Boolean(e.fields.parentId));
  await assert.rejects(f.workspace.setTask('create', { ...task, id: 'S-1', type: 'subtask', parentId: task.id, dependsOn: [milestone.id] }), e => Boolean(e.fields.dependsOn));
  await assert.rejects(f.workspace.removeTask(milestone.id), /child items/);
  assert.equal(f.workspace.snapshot().project.tasks.length, 2);
});
test('dependency options support parent scopes without exposing self or descendants', () => {
  const project = hierarchyProject({ tasks: [milestone, task, { ...task, id: 'S-1', type: 'subtask', parentId: task.id }, { ...task, id: 'S-2', type: 'subtask', parentId: task.id }, { ...task, id: 'T-2' }, { ...milestone, id: 'M-2' }] });
  const candidate = project.tasks.find(t => t.id === 'S-1');
  assert.deepEqual(scopeChoices(project, candidate).map(s => s.id), [task.id, milestone.id, '']);
  assert.deepEqual(new Set(dependencyChoices(project, candidate).map(t => t.id)), new Set(['S-2', 'T-2', 'M-2']));
});
test('cross-level dependency cycles are detected through milestone completion', () => {
  const project = { tasks: [milestone, { ...task, dependsOn: ['M-2'] }, { ...milestone, id: 'M-2', dependsOn: [milestone.id] }] };
  assert.ok(validateProject(project).findings.some(f => f.rule === 'DEPENDENCY_CYCLE'));
});
test('moving an item renumbers its children but retains stable dependency links', async t => {
  const f = await fixture(t); await f.workspace.setTask('create', milestone); await f.workspace.setTask('create', task);
  await f.workspace.setTask('create', { ...task, id: 'S-1', type: 'subtask', parentId: task.id });
  await f.workspace.setTask('create', { ...task, id: 'S-2', type: 'subtask', parentId: task.id, start: '2027-01-06', finish: '2027-01-06', dependsOn: ['S-1'] });
  await f.workspace.setTask('create', { ...milestone, id: 'M-2' });
  const s = await f.workspace.saveTask('update', { id: task.id, parentId: 'M-2' });
  assert.equal(s.project.tasks.find(t => t.id === 'S-2').number, '2.1.2'); assert.deepEqual(s.project.tasks.find(t => t.id === 'S-2').dependsOn, ['S-1']);
  await assert.rejects(f.workspace.removeTask('S-1'), /dependencies/);
});
test('CSV preserves Unicode, multiline strings, quotes, formula-like titles, and hierarchy', () => {
  for (const title of ['=SUM(1,2)', '+formula', '-text', '@reference', "'literal", 'Café, "scope"\nsecond line']) {
    const row = { ...task, title, dependsOn: ['T-002', 'M-02'] }; const csv = registerCsv([milestone, row]);
    assert.deepEqual(parseCsv(csv).find(t => t.id === task.id), row);
    if (/^[=+\-@']/.test(title)) assert.ok(csv.includes(`"'${title.replaceAll('"', '""')}"`));
  }
  assert.throws(() => parseCsv('wrong,headers\n'), /headers/); assert.throws(() => parseCsv(registerCsv([]) + '"unfinished'), /not closed/);
});
test('outside edits and stale revisions do not leave a phantom saved task', async t => {
  const f = await fixture(t, 'baseline'), before = f.workspace.snapshot();
  await assert.rejects(f.workspace.saveTask('create', { ...task, parentId: 'M-01', start: '2026-12-19', finish: '2026-12-20' }, -1), e => e.status === 409);
  const external = parseCsv(await readFile(f.file('register'), 'utf8')); external[1].title = 'Changed in Excel'; const csv = registerCsv(external); await writeFile(f.file('register'), csv);
  await assert.rejects(f.workspace.saveTask('create', { ...task, parentId: 'M-01', start: '2026-12-19', finish: '2026-12-20' }), e => e.status === 409);
  assert.equal(f.workspace.snapshot().project.tasks.length, before.project.tasks.length); assert.equal(f.workspace.isDirty(), false); assert.equal(await readFile(f.file('register'), 'utf8'), csv);
  assert.equal((await f.workspace.reload()).project.tasks[1].title, 'Changed in Excel');
});
test('existing imported findings remain visible without vetoing file saves', async t => {
  const f = await fixture(t, 'baseline'); const rows = parseCsv(await readFile(f.file('register'), 'utf8')); rows[1].start = '';
  await writeFile(f.file('register'), registerCsv(rows)); await f.workspace.reload();
  const saved = await f.workspace.saveTask('create', { ...task, parentId: 'M-01', start: '2026-12-19', finish: '2026-12-20' });
  assert.equal(saved.result.status, 'FAIL'); assert.equal(saved.dirty, false); assert.equal(parseCsv(await readFile(f.file('register'), 'utf8')).length, 7);
});
test('old flat registers upgrade only on save and retain original CSV bytes', async t => {
  const f = await fixture(t), metadata = JSON.parse(await readFile(f.file('project'), 'utf8'));
  metadata.schemaVersion = 1; metadata.calendar = 'Monday–Friday; no holidays'; await writeFile(f.file('project'), JSON.stringify(metadata));
  const csv = '\uFEFF"Task ID","Task","Owner","Type","Start","Finish","Progress (%)","Depends on"\r\n"T-1","Original task","Alex","task","2027-01-04","2027-01-05","50",""\r\n"M-1","Original review","Alex","milestone","2027-01-06","2027-01-06","0","T-1"\r\n';
  await writeFile(f.file('register'), csv);
  const loaded = await f.workspace.reload(); assert.match(loaded.migrationNote, /Imported work/); assert.equal(loaded.project.tasks[2].type, 'task'); assert.deepEqual(loaded.project.tasks[2].dependsOn, ['T-1']); assert.equal(await readFile(f.file('register'), 'utf8'), csv);
  await f.workspace.save(); const backups = await readdir(path.join(f.state.folder, 'Backups'));
  assert.ok((await Promise.all(backups.filter(n => n.endsWith('.csv')).map(n => readFile(path.join(f.state.folder, 'Backups', n), 'utf8')))).includes(csv));
  assert.ok(backups.some(n => n.startsWith('Project-before-upgrade-')));
  const reopened = await new ProjectWorkspace().openFile(f.file('project')); assert.equal(reopened.migrationNote, null); assert.equal(reopened.project.tasks[2].number, '1.2'); assert.equal(reopened.project.tasks[1].progress, .5);
  assert.equal(JSON.parse(await readFile(f.file('project'), 'utf8')).calendar, CALENDAR);
});
test('creation preserves existing folders and managed paths cannot be redirected', async t => {
  const f = await fixture(t); await writeFile(path.join(f.state.folder, 'keep.txt'), 'preserve');
  await assert.rejects(f.workspace.create(f.parent, { name: 'File Workflow Test' }), e => e.status === 409); assert.equal(await readFile(path.join(f.state.folder, 'keep.txt'), 'utf8'), 'preserve');
  const s = await f.workspace.create(f.parent, { name: '../another' }); assert.equal(path.dirname(s.folder), await realpath(f.parent));
  await assert.rejects(f.workspace.create(f.parent, { name: 'CON' }), /different project name/);
  await assert.rejects(f.workspace.fileFor('../private.csv'), /not available/);
  const metadata = JSON.parse(await readFile(f.file('project'), 'utf8')); metadata.register = '../private.csv'; await writeFile(f.file('project'), JSON.stringify(metadata));
  await assert.rejects(new ProjectWorkspace().openFile(f.file('project')), /unsupported structure/);
});
test('export failure reports a saved register and locked saves preserve the form candidate', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', milestone);
  await writeFile(path.join(f.state.folder, '.ea-write.lock'), 'test');
  await assert.rejects(f.workspace.saveTask('create', task), e => e.status === 409); assert.equal(f.workspace.snapshot().project.tasks.length, 1); await rm(path.join(f.state.folder, '.ea-write.lock'));
  await rm(f.file('gantt')); await mkdir(f.file('gantt'));
  const s = await f.workspace.saveTask('create', task); assert.equal(s.dirty, false); assert.match(s.artifactError, /register is saved/); assert.equal(parseCsv(await readFile(f.file('register'), 'utf8')).length, 2);
});
test('Gantt scales actual dates, renders containers, and escapes user labels', () => {
  const chart = { start: '2027-01-04', finish: '2028-04-05', tasks: [{ ...task, number: '1.1', title: '<script>alert(1)</script>', finish: '2028-04-05' }, { ...milestone, number: '1', isSummary: true, start: '2027-01-04', finish: '2028-04-05' }] };
  const svg = ganttSvg(chart, '<img src=x onerror=alert(1)>'); assert.match(svg, /2027/); assert.match(svg, /week columns/); assert.match(svg, /&lt;script&gt;/); assert.doesNotMatch(svg, /<script|<img|<polygon/);
});
test('AI item additions, updates and removals save automatically using visible numbers', async t => {
  const f = await fixture(t); const roster = teamSetup({ tasks: [milestone] }); await f.workspace.saveTeams(roster); const context = { workspace: f.workspace, access: {}, target: 'workspace' };
  await executeProjectTool('add_task', { title: milestone.title, owner: milestone.owner, type: 'milestone', parent_id: '', reporting_date: milestone.reportingDate, start: '', finish: '', progress_percent: 0, depends_on: [] }, context);
  const added = await executeProjectTool('add_task', { title: task.title, owner: task.owner, type: task.type, parent_id: '1', start: task.start, finish: task.finish, progress_percent: 25, depends_on: [] }, context);
  assert.equal(added.state.dirty, false); assert.equal(added.result.autosave, true); assert.equal(added.result.project.tasks[1].number, '1.1'); assert.ok(!JSON.stringify(added.result).includes(f.parent));
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8'))[1].title, task.title);
  await executeProjectTool('update_task', { task_id: '1.1', title: 'Updated by AI' }, context);
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8'))[1].title, 'Updated by AI');
  await executeProjectTool('remove_task', { task_id: '1.1' }, context);
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8')).length, 1);
  assert.ok(!projectToolDefinitions(true)[0].tools.some(t => t.name === 'save_project'));
  const defs = projectToolDefinitions(true); assert.throws(() => validateToolArguments('open_project', { path: 'arbitrary' }, defs), /invalid tool arguments/);
  await assert.rejects(executeProjectTool('add_task', {}, { ...context, target: 'baseline' }), /Select a real project/);
});

test('milestones require one real reporting date and retain it across saves and reopening', async t => {
  const f = await fixture(t);
  for (const reportingDate of ['', '2027-02-30']) await assert.rejects(f.workspace.saveTask('create', { ...milestone, reportingDate }), e => Boolean(e.fields.reportingDate));
  assert.equal(f.workspace.snapshot().project.tasks.length, 0);
  await f.workspace.saveTask('create', { ...milestone, reportingDate: '2027-01-10' });
  await f.workspace.saveTask('create', { ...task, start: '2027-01-09', finish: '2027-01-10' });
  await f.workspace.saveTask('update', { id: task.id, start: '2027-01-08', finish: '2027-01-08' });
  const rows = parseCsv(await readFile(f.file('register'), 'utf8'));
  assert.equal(rows[0].reportingDate, '2027-01-10'); assert.equal(rows[0].start, ''); assert.equal(rows[0].finish, '');
  const reopened = await new ProjectWorkspace().openFile(f.file('project'));
  assert.equal(reopened.project.tasks[0].reportingDate, '2027-01-10'); assert.equal(reopened.project.tasks[0].finish, '2027-01-10');
  assert.equal(reopened.result.chart.finish, '2027-01-10');
  assert.match(await readFile(f.file('gantt'), 'utf8'), /reporting date 01\/10\/2027/);
});

test('tasks and subtasks cannot exceed the milestone date, including moves and deadline edits', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', { ...milestone, reportingDate: '2027-01-10' });
  const original = await readFile(f.file('register'), 'utf8');
  for (const dates of [{ start: '2027-01-11', finish: '2027-01-12' }, { start: '2027-01-09', finish: '2027-01-11' }]) {
    await assert.rejects(f.workspace.saveTask('create', { ...task, ...dates }), e => Boolean(e.fields.finish));
    assert.equal(await readFile(f.file('register'), 'utf8'), original);
  }
  await f.workspace.saveTask('create', { ...task, start: '2027-01-09', finish: '2027-01-10' });
  await assert.rejects(f.workspace.saveTask('create', { ...task, id: 'S-1', type: 'subtask', parentId: task.id, start: '2027-01-10', finish: '2027-01-11' }), e => Boolean(e.fields.finish));
  await f.workspace.saveTask('create', { ...task, id: 'S-1', type: 'subtask', parentId: task.id, start: '2027-01-10', finish: '2027-01-10' });
  const before = await readFile(f.file('register'), 'utf8');
  await assert.rejects(f.workspace.saveTask('update', { id: milestone.id, reportingDate: '2027-01-09' }), e => Boolean(e.fields.reportingDate));
  await f.workspace.saveTask('create', { ...milestone, id: 'M-EARLY', reportingDate: '2027-01-09' });
  await assert.rejects(f.workspace.saveTask('update', { id: task.id, parentId: 'M-EARLY' }), e => Boolean(e.fields.finish));
  assert.equal(f.workspace.snapshot().project.tasks.find(t => t.id === task.id).parentId, milestone.id);
  assert.equal(parseCsv(before)[0].reportingDate, '2027-01-10');
});

test('version 2 registers carry forward existing dates in memory and preserve both original files', async t => {
  const f = await fixture(t), metadata = JSON.parse(await readFile(f.file('project'), 'utf8'));
  metadata.schemaVersion = 2; const json = JSON.stringify(metadata); await writeFile(f.file('project'), json);
  const csv = '\uFEFF"Number","Task ID","Parent ID","Task","Owner","Type","Start","Finish","Progress (%)","Depends on"\r\n"1","M-ROOT","","Original goal","Alex","milestone","2027-01-04","2027-01-10","50",""\r\n"1.1","T-001","M-ROOT","Original task","Alex","task","2027-01-04","2027-01-10","50",""\r\n';
  await writeFile(f.file('register'), csv);
  const loaded = await f.workspace.reload(); assert.equal(loaded.dirty, false); assert.equal(loaded.needsUpgrade, true); assert.equal(loaded.project.tasks[0].reportingDate, '2027-01-10');
  assert.match(loaded.migrationNote, /latest existing scheduled dates/); assert.equal(await readFile(f.file('register'), 'utf8'), csv); assert.equal(await readFile(f.file('project'), 'utf8'), json);
  await f.workspace.setTask('update', { id: 'T-001', owner: 'Updated owner' }); const backups = await readdir(path.join(f.state.folder, 'Backups'));
  const bytes = await Promise.all(backups.map(n => readFile(path.join(f.state.folder, 'Backups', n), 'utf8')));
  assert.ok(bytes.includes(csv)); assert.ok(bytes.includes(json));
  const reopened = await new ProjectWorkspace().openFile(f.file('project')); assert.equal(reopened.project.tasks[0].reportingDate, '2027-01-10'); assert.equal(reopened.dirty, false); assert.equal(reopened.needsUpgrade, false); assert.equal(reopened.project.tasks[1].owner, 'Updated owner');
  assert.equal(JSON.parse(await readFile(f.file('project'), 'utf8')).schemaVersion, 4);
});


test('register progress patches persist percentages, completion and reset without changing other fields', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', milestone); await f.workspace.saveTask('create', task);
  await f.workspace.saveTask('create', { ...task, id: 'S-1', type: 'subtask', parentId: task.id });
  for (const progress of [.375, 1, 0]) {
    const saved = await f.workspace.saveTask('update', { id: 'S-1', progress }, f.workspace.revision);
    const rows = parseCsv(await readFile(f.file('register'), 'utf8')), subtask = rows.find(t => t.id === 'S-1');
    assert.equal(subtask.progress, progress); assert.equal(subtask.title, task.title); assert.equal(subtask.start, task.start); assert.equal(saved.project.tasks[0].progress, progress); assert.equal(saved.project.tasks[1].progress, progress);
    const reopened = await new ProjectWorkspace().openFile(f.file('project')); assert.equal(reopened.project.tasks.find(t => t.id === 'S-1').progress, progress);
  }
  const before = await readFile(f.file('register'));
  await assert.rejects(f.workspace.saveTask('update', { id: 'S-1', progress: 1.01 }), e => Boolean(e.fields.progress));
  assert.deepEqual(await readFile(f.file('register')), before);
});


test('same-day dependencies save and reopen for tasks and subtasks while earlier work stays rejected', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', milestone); await f.workspace.saveTask('create', task);
  const successor = { ...task, id: 'T-NEXT', title: 'Same-day handoff', start: task.finish, finish: '2027-01-06', dependsOn: [task.id] };
  await f.workspace.saveTask('create', successor);
  await f.workspace.saveTask('create', { ...successor, id: 'S-NEXT', type: 'subtask', parentId: successor.id });
  const reopened = await new ProjectWorkspace().openFile(f.file('project'));
  assert.equal(reopened.project.tasks.find(t => t.id === 'S-NEXT').start, task.finish);
  assert.ok(!reopened.result.findings.some(f => f.rule === 'FS_DEPENDENCY'));
  const bytes = await readFile(f.file('register'));
  await assert.rejects(f.workspace.saveTask('update', { id: 'S-NEXT', start: '2027-01-04' }), e => Boolean(e.fields.start));
  assert.deepEqual(await readFile(f.file('register')), bytes);
  await f.workspace.saveTask('update', { id: 'S-NEXT', start: '2027-01-06' });
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8')).find(t => t.id === 'S-NEXT').start, '2027-01-06');
});


test('Add Item can save a milestone alone or a complete hierarchy with one validated write', async t => {
  const f = await fixture(t);
  await f.workspace.addItems([milestone], f.workspace.revision);
  assert.equal(f.workspace.snapshot().project.tasks.length, 1);
  const revision = f.workspace.revision, backups = (await readdir(path.join(f.state.folder, 'Backups'))).length;
  const parent = { ...task, start: '', finish: '' }, first = { ...task, id: 'S-A', type: 'subtask', parentId: task.id }, second = { ...first, id: 'S-B', title: 'Second subtask', start: '2027-01-05', finish: '2027-01-06', dependsOn: ['S-A'] };
  const saved = await f.workspace.addItems([parent, first, second], revision);
  assert.equal(saved.revision, revision + 1); assert.equal(saved.project.tasks.length, 4); assert.equal(saved.project.tasks[1].start, '2027-01-04'); assert.equal(saved.project.tasks[1].finish, '2027-01-06');
  assert.equal((await readdir(path.join(f.state.folder, 'Backups'))).length, backups + 1);
  const reopened = await new ProjectWorkspace().openFile(f.file('project')); assert.deepEqual(reopened.project.tasks.map(t => t.number), ['1', '1.1', '1.1.1', '1.1.2']); assert.equal(reopened.result.errors, 0);
});

test('Add Item creates new milestone, optional task and nested subtask together and preserves existing records', async t => {
  const f = await fixture(t); await f.workspace.saveTask('create', milestone); await f.workspace.saveTask('create', task);
  const goal = { ...milestone, id: 'M-NEW', title: 'New goal' }, parent = { ...task, id: 'T-NEW', parentId: goal.id, start: '', finish: '', progress: 0 }, child = { ...task, id: 'S-NEW', type: 'subtask', parentId: parent.id, progress: 0 };
  await f.workspace.addItems([goal, parent, child], f.workspace.revision);
  const rows = parseCsv(await readFile(f.file('register'), 'utf8')); assert.deepEqual(rows.find(t => t.id === task.id), task); assert.equal(rows.length, 5); assert.equal(rows.find(t => t.id === child.id).parentId, parent.id);
  await f.workspace.addItems([{ ...task, id: 'T-ONLY', progress: 0 }], f.workspace.revision); assert.equal(f.workspace.snapshot().project.tasks.length, 6);
});

test('invalid Add Item sections reject every addition and leave CSV, revision and backups untouched', async t => {
  const f = await fixture(t), bytes = await readFile(f.file('register')), revision = f.workspace.revision;
  const invalid = { ...task, title: '', finish: '2027-02-01' };
  await assert.rejects(f.workspace.addItems([milestone, invalid], revision), e => Boolean(e.fields[task.id].title && e.fields[task.id].finish));
  assert.deepEqual(await readFile(f.file('register')), bytes); assert.equal(f.workspace.revision, revision); assert.equal(f.workspace.snapshot().project.tasks.length, 0); assert.ok(!(await readdir(f.state.folder)).includes('Backups'));
  await assert.rejects(f.workspace.addItems([milestone, { ...task, parentId: 'M-MISSING' }], revision), e => Boolean(e.fields[task.id].parentId));
  assert.deepEqual(await readFile(f.file('register')), bytes);
});

test('batch additions reject duplicate IDs, dependency cycles and stale or externally changed projects', async t => {
  const f = await fixture(t), revision = f.workspace.revision;
  await assert.rejects(f.workspace.addItems([milestone, milestone], revision));
  const a = { ...task, dependsOn: ['T-B'] }, b = { ...task, id: 'T-B', dependsOn: [task.id] };
  await assert.rejects(f.workspace.addItems([milestone, a, b], revision), e => Boolean(e.fields)); assert.equal(f.workspace.revision, revision);
  await f.workspace.addItems([milestone], revision);
  await assert.rejects(f.workspace.addItems([task], revision), /out of date/);
  const changed = (await readFile(f.file('register'), 'utf8')).replace(milestone.title, 'Changed outside the app'); await writeFile(f.file('register'), changed);
  await assert.rejects(f.workspace.addItems([task], f.workspace.revision), e => e.status === 409);
  assert.equal(await readFile(f.file('register'), 'utf8'), changed); assert.equal(f.workspace.snapshot().project.tasks.length, 1);
});

test('adding child work cannot introduce a dependency error in an existing summary', async t => {
  const f = await fixture(t); await f.workspace.addItems([milestone, task, { ...task, id: 'T-NEXT', start: '2027-01-05', finish: '2027-01-06', dependsOn: [task.id] }]);
  const before = await readFile(f.file('register'));
  await assert.rejects(f.workspace.addItems([{ ...task, id: 'S-EARLY', type: 'subtask', parentId: 'T-NEXT', dependsOn: [] }]), e => Boolean(e.fields['S-EARLY'].dependsOn));
  assert.deepEqual(await readFile(f.file('register')), before);
});


test('completion gates protect CSV and model writes, including precision rounding and reopening prerequisites', async t => {
  const f = await fixture(t); await f.workspace.addItems([milestone, task, { ...task, id: 'T-NEXT', title: 'Dependent task', start: task.finish, finish: '2027-01-06', progress: 0, dependsOn: [task.id] }]);
  await f.workspace.saveTeams(teamSetup(f.workspace.snapshot().project));
  const before = await readFile(f.file('register')), revision = f.workspace.revision;
  for (const progress of [1, .99999999999]) await assert.rejects(f.workspace.saveTask('update', { id: 'T-NEXT', progress }), e => Boolean(e.fields.progress && /Inspect the prototype/.test(e.fields.progress)));
  await assert.rejects(executeProjectTool('update_task', { task_id: 'T-NEXT', progress_percent: 100 }, { workspace: f.workspace, access: {}, target: 'workspace' }), e => Boolean(e.fields.progress));
  assert.deepEqual(await readFile(f.file('register')), before); assert.equal(f.workspace.revision, revision);
  await f.workspace.saveTask('update', { id: 'T-NEXT', progress: .5 });
  await f.workspace.saveTask('update', { id: task.id, progress: 1 }); await f.workspace.saveTask('update', { id: 'T-NEXT', progress: 1 });
  const completed = await readFile(f.file('register')); await assert.rejects(f.workspace.saveTask('update', { id: task.id, progress: 0 }), e => Boolean(e.fields.progress && /Reopen.*Dependent task/.test(e.fields.progress))); assert.deepEqual(await readFile(f.file('register')), completed);
  const reopened = await new ProjectWorkspace().openFile(f.file('project')); assert.equal(reopened.project.tasks.find(t => t.id === 'T-NEXT').progress, 1);
  await f.workspace.saveTask('update', { id: 'T-NEXT', progress: 0 }); await f.workspace.saveTask('update', { id: task.id, progress: 0 });
});

test('subtasks cannot bypass a dependency on their parent task', async t => {
  const f = await fixture(t), parent = { ...task, id: 'T-PARENT', title: 'Dependent parent', start: task.finish, finish: '2027-01-06', progress: 0, dependsOn: [task.id] };
  const child = { ...parent, id: 'S-FIRST', type: 'subtask', parentId: parent.id, dependsOn: [] }, other = { ...child, id: 'S-SECOND' };
  await f.workspace.addItems([milestone, task, parent, child, other]); const before = await readFile(f.file('register'));
  await assert.rejects(f.workspace.saveTask('update', { id: child.id, progress: 1 }), e => Boolean(e.fields.progress)); assert.deepEqual(await readFile(f.file('register')), before);
  await f.workspace.saveTask('update', { id: task.id, progress: 1 }); await f.workspace.saveTask('update', { id: child.id, progress: 1 }); assert.equal(f.workspace.snapshot().project.tasks.find(t => t.id === parent.id).progress, .5);
  await f.workspace.saveTask('update', { id: other.id, progress: 1 }); assert.equal(f.workspace.snapshot().project.tasks.find(t => t.id === parent.id).progress, 1);
});

test('pre-existing invalid completion is reported on open without silently rewriting the register', async t => {
  const f = await fixture(t, 'baseline');const rows = parseCsv(await readFile(f.file('register'), 'utf8'));rows.find(t => t.id === 'T-03').progress = 1; const csv = registerCsv(rows); await writeFile(f.file('register'), csv);
  const workspace = new ProjectWorkspace(), opened = await workspace.openFile(f.file('project')); assert.ok(opened.result.findings.some(f => f.rule === 'COMPLETION_DEPENDENCY' && f.taskId === 'T-03')); assert.equal(await readFile(f.file('register'), 'utf8'), csv);
  await workspace.saveTask('update', { id: 'T-03', progress: 0 }); assert.ok(!workspace.snapshot().result.findings.some(f => f.rule === 'COMPLETION_DEPENDENCY'));
});

test('grouped additions reject completed work with unfinished prerequisites before any write', async t => {
  const f = await fixture(t); await f.workspace.addItems([milestone, task]); const before = await readFile(f.file('register'));
  const successor = { ...task, id: 'T-NEXT', start: task.finish, finish: '2027-01-06', progress: 1, dependsOn: [task.id] };
  await assert.rejects(f.workspace.addItems([successor]), e => Boolean(e.fields[successor.id].progress)); assert.deepEqual(await readFile(f.file('register')), before);
});
