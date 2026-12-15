import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, writeFile, realpath, rm, rename, readdir } from 'node:fs/promises';
import { ProjectWorkspace } from '../lib/workspace.mjs';
import { executeProjectTool } from '../lib/tools.mjs';

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ea-records-test-'))), tempRoot = await realpath(tmpdir());
  t.after(async () => { if (path.dirname(path.resolve(root)) !== tempRoot || !path.basename(root).startsWith('ea-records-test-')) throw Error('Unsafe cleanup'); await rm(root, { recursive: true, force: true }); });
  const w = new ProjectWorkspace(); await w.create(root, { name: 'Item records test' });
  const m = { id: 'M-1', type: 'milestone', title: 'Goal', parentId: null, reportingDate: '2026-12-23', start: '', finish: '', progress: 0, owner: 'QA', dependsOn: [] };
  const a = { ...m, id: 'T-1', type: 'task', parentId: m.id, title: 'Work', start: '2026-12-15', finish: '2026-12-16' }; delete a.reportingDate;
  const s = { ...a, id: 'S-1', type: 'subtask', parentId: a.id, title: 'Child work' }; await w.addItems([m, a, s]);
  return { root, w, m, a, s, files: w.snapshot().files };
}
test('notes at every hierarchy level save to metadata, survive edits and reopening, and leave CSV bytes unchanged', async t => {
  const f = await fixture(t), csv = await readFile(f.files.register);
  for (const id of [f.m.id, f.a.id, f.s.id]) await f.w.changeItemRecord(id, 'add-note', { text: 'Results ✓\nSecond line <plain text>' }, f.w.revision);
  const first = f.w.itemRecord(f.s.id).notes[0]; await f.w.changeItemRecord(f.s.id, 'edit-note', { noteId: first.id, text: 'Revised result' });
  assert.equal(f.w.itemRecord(f.s.id).notes[0].createdAt, first.createdAt);
  assert.equal(f.w.itemRecord(f.s.id).notes[0].text, 'Revised result'); assert.deepEqual(await readFile(f.files.register), csv);
  const metadata = JSON.parse(await readFile(f.files.project, 'utf8')); assert.equal(metadata.schemaVersion, 4); assert.equal(metadata.itemRecords[f.m.id].notes.length, 1);
  const reopened = new ProjectWorkspace(); await reopened.openFile(f.files.project); assert.equal(reopened.itemRecord(f.s.id).notes[0].text, 'Revised result');
  await reopened.changeItemRecord(f.s.id, 'remove-note', { noteId: first.id }); assert.equal(reopened.itemRecord(f.s.id).notes.length, 0);
  assert.ok((await readdir(path.join(path.dirname(f.files.project), 'Backups'))).some(name => name.startsWith('Project-')));
});
test('file links preserve originals, deduplicate, support relative project files and external engineering files', async t => {
  const f = await fixture(t), local = path.join(path.dirname(f.files.project), 'Results.xlsx'), external = path.join(f.root, 'Simulation.cas');
  await writeFile(local, 'synthetic spreadsheet'); await writeFile(external, 'simulation bytes'); const csv = await readFile(f.files.register);
  await f.w.linkFiles(f.s.id, [local, external, external]); let files = f.w.itemRecord(f.s.id).files; assert.equal(files.length, 2);
  assert.equal(files[0].path, 'Results.xlsx'); assert.equal(files[1].path, await realpath(external));
  assert.equal(await f.w.linkedFileFor(f.s.id, files[0].id), local); assert.equal(await readFile(external, 'utf8'), 'simulation bytes'); assert.deepEqual(await readFile(f.files.register), csv);
  await f.w.saveTask('update', { id: f.s.id, title: 'Renamed child' }); assert.equal(f.w.itemRecord(f.s.id).files[0].id, files[0].id);
  const reopened = new ProjectWorkspace(); await reopened.openFile(f.files.project); assert.equal(reopened.itemRecord(f.s.id).files.length, 2);
  await reopened.changeItemRecord(f.s.id, 'unlink-file', { fileId: files[1].id }); assert.equal(await readFile(external, 'utf8'), 'simulation bytes');
  const originalFolder = path.dirname(f.files.project), movedFolder = path.join(f.root, 'Moved project');
  for (const target of [originalFolder, movedFolder]) assert.equal(path.dirname(path.resolve(target)), path.resolve(f.root));
  await rename(originalFolder, movedFolder); await reopened.openFile(path.join(movedFolder, 'Project.ea.json'));
  assert.equal(await reopened.linkedFileFor(f.s.id, files[0].id), path.join(movedFolder, 'Results.xlsx'));
});
test('invalid multi-file selections, missing files, stale revisions and locks cannot leave phantom links or notes', async t => {
  const f = await fixture(t), file = path.join(f.root, 'good.cas'); await writeFile(file, 'contents');
  const metadata = await readFile(f.files.project), revision = f.w.revision;
  await assert.rejects(f.w.linkFiles(f.a.id, [file, path.join(f.root, 'missing.cas')]), /unavailable/); assert.equal(f.w.itemRecord(f.a.id).files.length, 0); assert.deepEqual(await readFile(f.files.project), metadata);
  await assert.rejects(f.w.linkFiles(f.a.id, [f.root]), /regular file/);
  await assert.rejects(f.w.changeItemRecord(f.a.id, 'add-note', { text: ' ' }), /Enter a note/);
  await f.w.changeItemRecord(f.a.id, 'add-note', { text: 'First' }, revision);
  await assert.rejects(f.w.changeItemRecord(f.a.id, 'add-note', { text: 'Stale' }, revision), /out of date/);
  const saved = await readFile(f.files.project); await writeFile(path.join(path.dirname(f.files.project), '.ea-write.lock'), 'test lock');
  await assert.rejects(f.w.changeItemRecord(f.a.id, 'add-note', { text: 'Locked' }), /Another save/); assert.equal(f.w.itemRecord(f.a.id).notes.length, 1); assert.deepEqual(await readFile(f.files.project), saved);
});
test('custom file types persist without restricting all-files links or reading linked file contents', async t => {
  const f = await fixture(t); const result = await f.w.addFileType('Casino simulations', '.cas, .dat, .cas');
  assert.deepEqual(result.project.fileTypes[0].extensions, ['cas', 'dat']); assert.ok(result.fileTypes.some(type => type.id === 'word')); assert.ok(result.fileTypes.some(type => type.id === 'excel')); assert.ok(result.fileTypes.some(type => type.id === 'all'));
  await assert.rejects(f.w.addFileType('Invalid', '../exe'), /extensions/); await assert.rejects(f.w.addFileType('Casino simulations', 'cas'), /already exists/);
  const file = path.join(f.root, 'large.cas'); await writeFile(file, Buffer.alloc(3 * 1024 * 1024, 7)); await f.w.linkFiles(f.a.id, [file]);
  await f.w.changeItemRecord(f.a.id, 'add-note', { text: 'Observed convergence.' });
  const model = (await executeProjectTool('get_project', {}, { workspace: f.w, target: 'workspace' })).result;
  assert.equal(model.project.itemRecords[f.a.id].files[0].name, 'large.cas'); assert.equal(model.project.itemRecords[f.a.id].notes[0].text, 'Observed convergence.'); assert.ok(!JSON.stringify(model).includes(f.root)); assert.ok(!Object.hasOwn(model.project.itemRecords[f.a.id].files[0], 'path'));
  const reopened = await new ProjectWorkspace().openFile(f.files.project); assert.equal(reopened.project.fileTypes[0].name, 'Casino simulations');
});
test('opening old projects does not migrate until a record change, then preserves original metadata in backups', async t => {
  const f = await fixture(t), metadata = JSON.parse(await readFile(f.files.project, 'utf8')); metadata.schemaVersion = 3; delete metadata.itemRecords; delete metadata.fileTypes;
  const before = JSON.stringify(metadata); await writeFile(f.files.project, before); const csv = await readFile(f.files.register);
  const w = new ProjectWorkspace(); await w.openFile(f.files.project); assert.equal(await readFile(f.files.project, 'utf8'), before); assert.equal(w.itemRecord(f.m.id).notes.length, 0);
  await w.changeItemRecord(f.m.id, 'add-note', { text: 'New evidence note' }); assert.deepEqual(await readFile(f.files.register), csv);
  const backups = await readdir(path.join(path.dirname(f.files.project), 'Backups')); const originals = await Promise.all(backups.filter(name => name.startsWith('Project-before-upgrade-')).map(name => readFile(path.join(path.dirname(f.files.project), 'Backups', name), 'utf8'))); assert.ok(originals.includes(before));
});
test('external metadata edits and malformed records are preserved for review instead of overwritten', async t => {
  const f = await fixture(t), original = JSON.parse(await readFile(f.files.project, 'utf8')); original.description = 'Edited outside'; const edited = JSON.stringify(original); await writeFile(f.files.project, edited);
  await assert.rejects(f.w.changeItemRecord(f.a.id, 'add-note', { text: 'Should not save' }), /edited outside/); assert.equal(await readFile(f.files.project, 'utf8'), edited);
  original.itemRecords = { [f.a.id]: { notes: [{ text: 'Malformed note' }], files: [] } }; const corrupt = JSON.stringify(original); await writeFile(f.files.project, corrupt);
  await assert.rejects(new ProjectWorkspace().openFile(f.files.project), /saved note is invalid/); assert.equal(await readFile(f.files.project, 'utf8'), corrupt);
});
test('missing links report repair guidance and item removal never deletes the linked file', async t => {
  const f = await fixture(t), original = path.join(f.root, 'work.cas'), moved = path.join(f.root, 'renamed.cas'); await writeFile(original, 'work'); await f.w.linkFiles(f.s.id, [original]); const file = f.w.itemRecord(f.s.id).files[0];
  await rename(original, moved); await assert.rejects(f.w.linkedFileFor(f.s.id, file.id), /may have moved/);
  await f.w.changeItemRecord(f.s.id, 'unlink-file', { fileId: file.id }); await f.w.linkFiles(f.s.id, [moved]); await f.w.removeTask(f.s.id);
  assert.ok(!Object.hasOwn(f.w.snapshot().project.itemRecords, f.s.id)); assert.equal(await readFile(moved, 'utf8'), 'work');
});
test('file opening is limited to registered file IDs and rejects executable launch and relative escapes', async t => {
  const f = await fixture(t), file = path.join(f.root, 'script.cmd'); await writeFile(file, 'synthetic, never executed'); await f.w.linkFiles(f.a.id, [file]); const linked = f.w.itemRecord(f.a.id).files[0];
  await assert.rejects(f.w.linkedFileFor(f.a.id, 'other-file-id'), /no longer exists/); await assert.rejects(f.w.linkedFileFor(f.a.id, linked.id), /cannot be launched/); assert.equal(await f.w.linkedFileFor(f.a.id, linked.id, true), file);
  const manifest = JSON.parse(await readFile(f.files.project, 'utf8')); manifest.itemRecords[f.a.id].files[0].path = '../script.cmd'; await writeFile(f.files.project, JSON.stringify(manifest));
  await f.w.reload(); await assert.rejects(f.w.linkedFileFor(f.a.id, linked.id, true), /leaves the project folder/);
});
