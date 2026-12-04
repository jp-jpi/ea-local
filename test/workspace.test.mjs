import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, writeFile, readdir, mkdir, rm, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ProjectWorkspace, FILES, parseCsv, registerCsv } from '../lib/workspace.mjs';
import { executeProjectTool, projectToolDefinitions, validateToolArguments } from '../lib/tools.mjs';
import { ganttSvg } from '../lib/gantt.mjs';

async function fixture(t, sampleId = null) {
  const parent = await mkdtemp(path.join(tmpdir(), 'ea-workspace-test-'));
  t.after(async () => {
    if (path.dirname(path.resolve(parent)) !== path.resolve(tmpdir()) || !path.basename(parent).startsWith('ea-workspace-test-')) throw Error('Refusing cleanup outside this test folder.');
    await rm(parent, { recursive: true, force: true });
  });
  const workspace = new ProjectWorkspace();
  const state = await workspace.create(parent, { name: 'File Workflow Test', description: 'Synthetic test data', sampleId });
  return { parent, workspace, state, file: key => path.join(state.folder, FILES[key]) };
}
const task = { id: 'T-001', title: 'Inspect the prototype', owner: 'Sample owner', type: 'task', start: '2027-01-04', finish: '2027-01-05', progress: .25, dependsOn: [] };

test('create, draft edit, save, and reopen use ordinary accessible files', async t => {
  const f = await fixture(t);
  assert.deepEqual((await readdir(f.state.folder)).sort(), Object.values(FILES).sort());
  assert.equal(f.state.result.status, 'REVIEW');
  const original = await readFile(f.file('register'));
  const draft = await f.workspace.setTask('create', task, f.state.revision);
  assert.equal(draft.dirty, true); assert.deepEqual(await readFile(f.file('register')), original);
  const saved = await f.workspace.save(draft.revision);
  assert.equal(saved.dirty, false); assert.equal(saved.artifactError, null);
  assert.deepEqual(parseCsv(await readFile(f.file('register'), 'utf8')), [task]);
  const reopened = await new ProjectWorkspace().openFile(f.file('register'));
  assert.deepEqual(reopened.project.tasks, [task]); assert.equal(reopened.folder, f.state.folder);
  const report = JSON.parse(await readFile(f.file('validation'), 'utf8'));
  assert.equal(report.sourceHash, createHash('sha256').update(await readFile(f.file('register'))).digest('hex'));
  assert.match(await readFile(f.file('gantt'), 'utf8'), /Inspect the prototype/);
  const backups = await readdir(path.join(f.state.folder, 'Backups'));
  assert.equal(backups.length, 1); assert.deepEqual(await readFile(path.join(f.state.folder, 'Backups', backups[0])), original);
});
test('CSV round-trips Unicode, multiline text, commas, quotes, dependencies, and formula-like text', () => {
  const values = ['=SUM(1,2)', '+formula', '-text', '@reference', "'literal", 'Café, "scope"\nsecond line'];
  for (const title of values) {
    const row = { ...task, title, dependsOn: ['T-002', 'M-01'] };
    const csv = registerCsv([row]); assert.deepEqual(parseCsv(csv), [row]);
    if (/^[=+\-@']/.test(title)) assert.ok(csv.includes(`"'${title.replaceAll('"', '""')}"`));
  }
  assert.throws(() => parseCsv('wrong,headers\n'), /headers/);
  assert.throws(() => parseCsv(registerCsv([]) + '"unfinished'), /not closed/);
});
test('outside CSV edits cannot be overwritten and can be explicitly reloaded', async t => {
  const f = await fixture(t, 'baseline');
  await f.workspace.setTask('update', { id: 'T-01', title: 'Unsaved app change' });
  const external = parseCsv(await readFile(f.file('register'), 'utf8')); external[0].title = 'Changed in Excel';
  const csv = registerCsv(external); await writeFile(f.file('register'), csv);
  await assert.rejects(f.workspace.save(), error => error.status === 409 && /outside/.test(error.message));
  assert.equal(await readFile(f.file('register'), 'utf8'), csv); assert.equal(f.workspace.isDirty(), true);
  await assert.rejects(f.workspace.reload(), /Save the current draft/);
  const loaded = await f.workspace.reload({ discard: true }); assert.equal(loaded.project.tasks[0].title, 'Changed in Excel'); assert.equal(loaded.dirty, false);
});
test('validation blocks invalid saves while preserving the original files and draft', async t => {
  const f = await fixture(t), original = await readFile(f.file('register'));
  const draft = await f.workspace.setTask('create', { ...task, start: '', finish: '', dependsOn: ['UNKNOWN'] });
  assert.equal(draft.result.status, 'FAIL');
  await assert.rejects(f.workspace.save(), error => error.status === 422);
  assert.deepEqual(await readFile(f.file('register')), original); assert.equal(f.workspace.isDirty(), true);
});
test('stale edits and removing a referenced task are rejected; stable IDs survive edits', async t => {
  const f = await fixture(t, 'baseline');
  await assert.rejects(f.workspace.setTask('update', { id: 'T-01', title: 'Stale' }, -1), error => error.status === 409);
  await assert.rejects(f.workspace.removeTask('T-01'), /dependencies/);
  const state = await f.workspace.setTask('update', { id: 'T-02', progress: .9 });
  assert.equal(state.project.tasks[1].id, 'T-02'); assert.equal(state.project.tasks[2].dependsOn[0], 'T-02');
  await assert.rejects(f.workspace.setTask('create', task.id ? { ...task, id: 'T-01' } : task), /already exists/);
});
test('creation never overwrites an existing folder and cannot escape the chosen parent', async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.state.folder, 'keep.txt'), 'preserve');
  await assert.rejects(f.workspace.create(f.parent, { name: 'File Workflow Test' }), error => error.status === 409);
  assert.equal(await readFile(path.join(f.state.folder, 'keep.txt'), 'utf8'), 'preserve');
  const state = await f.workspace.create(f.parent, { name: '../another' }); assert.equal(path.dirname(state.folder), await realpath(f.parent));
  await assert.rejects(f.workspace.create(f.parent, { name: 'CON' }), /different project name/);
});
test('manifest path redirection and arbitrary file-opening requests are rejected', async t => {
  const f = await fixture(t);
  const manifest = JSON.parse(await readFile(f.file('project'), 'utf8')); manifest.register = '..\\private.csv';
  await writeFile(f.file('project'), JSON.stringify(manifest));
  await assert.rejects(new ProjectWorkspace().openFile(f.file('project')), /unsupported structure/);
  await assert.rejects(f.workspace.fileFor('..\\private.csv'), /not available/);
  await assert.rejects(new ProjectWorkspace().openFile(path.join(f.state.folder, 'other.csv')), /Choose Project/);
});
test('derived-file failure reports a saved register with a refresh problem', async t => {
  const f = await fixture(t); await rm(f.file('gantt')); await mkdir(f.file('gantt'));
  await f.workspace.setTask('create', task); const state = await f.workspace.save();
  assert.equal(state.dirty, false); assert.match(state.artifactError, /register is saved/);
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8'))[0].title, task.title);
});
test('Gantt uses actual dates, scales long projects, and escapes untrusted labels', () => {
  const chart = { start: '2027-01-04', finish: '2028-04-05', tasks: [{ ...task, title: '<script>alert(1)</script>', finish: '2028-04-05' }] };
  const svg = ganttSvg(chart, '<img src=x onerror=alert(1)>');
  assert.match(svg, /2027/); assert.match(svg, /week columns/); assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<script|<img/);
});
test('AI tools edit the same draft and save the same CSV without receiving file paths', async t => {
  const f = await fixture(t);
  const context = { workspace: f.workspace, access: {}, target: 'workspace' };
  const added = await executeProjectTool('add_task', { title: task.title, owner: task.owner, type: task.type, start: task.start, finish: task.finish, progress_percent: 25, depends_on: [] }, context);
  assert.equal(added.state.dirty, true); assert.equal(added.result.project.tasks[0].progress, .25);
  assert.ok(!JSON.stringify(added.result).includes(f.parent));
  await executeProjectTool('save_project', {}, context);
  assert.equal(parseCsv(await readFile(f.file('register'), 'utf8'))[0].title, task.title);
  const defs = projectToolDefinitions(true);
  assert.throws(() => validateToolArguments('open_project', { path: 'arbitrary' }, defs), /invalid tool arguments/);
  assert.throws(() => validateToolArguments('add_task', { title: 'bad' }, defs), /invalid tool arguments/);
  await assert.rejects(executeProjectTool('add_task', {}, { ...context, target: 'baseline' }), /Select a real project/);
});
