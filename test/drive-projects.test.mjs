import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, realpath, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ProjectWorkspace } from '../lib/workspace.mjs';
import { ProjectLibrary } from '../lib/project-library.mjs';
import { DriveProjects } from '../lib/drive-projects.mjs';
import { copyProjectFolder } from '../lib/project-copy.mjs';
import { executeProjectTool } from '../lib/tools.mjs';

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ea-drive-test-'))), temp = await realpath(tmpdir());
  t.after(async () => { if (path.dirname(root) !== temp || !path.basename(root).startsWith('ea-drive-test-')) throw Error('Unsafe cleanup'); await rm(root, { recursive: true, force: true }); });
  const driveRoot = path.join(root, 'Drive projects'); await mkdir(driveRoot);
  const store = await new DriveProjects(path.join(root, 'settings', 'drive-projects.json')).load(), w = new ProjectWorkspace();
  const state = await w.create(root, { name: 'Original project', sampleId: 'baseline' });
  return { root, driveRoot, store, w, state };
}
test('Drive folder settings persist, unavailable folders stay configured, and unreadable settings are preserved', async t => {
  const f = await fixture(t); assert.equal((await f.store.list()).status.configured, false);
  await f.store.configure(f.driveRoot); const reopened = await new DriveProjects(f.store.file).load(); assert.equal(await reopened.requireRoot(), f.driveRoot);
  assert.equal((await reopened.list()).status.available, true); assert.match((await reopened.list()).status.sync, /Check its sync status/);
  await rename(f.driveRoot, f.driveRoot + '-offline'); assert.equal((await reopened.list()).status.available, false); assert.equal(reopened.root, f.driveRoot); await assert.rejects(reopened.requireRoot(), /unavailable/);
  const broken = '{unreadable'; await writeFile(f.store.file, broken); const corrupt = await new DriveProjects(f.store.file).load(); assert.ok(corrupt.warning); assert.equal(await readFile(f.store.file, 'utf8'), broken);
  await corrupt.configure(f.driveRoot + '-offline'); const backups = await readdir(path.dirname(f.store.file)); const backup = backups.find(name => name.includes('.previous-')); assert.equal(await readFile(path.join(path.dirname(f.store.file), backup), 'utf8'), broken);
});
test('Drive discovery lists whole projects, deduplicates saved paths and opens opaque IDs without exposing paths to the model', async t => {
  const f = await fixture(t); await f.store.configure(f.driveRoot); const other = new ProjectWorkspace(); const state = await other.create(f.driveRoot, { name: 'Cloud project', sampleId: 'baseline' });
  await mkdir(path.join(f.driveRoot, 'Unrelated')); await writeFile(path.join(f.driveRoot, 'Unrelated', 'Project.ea.json'), '{}');
  await mkdir(path.join(f.driveRoot, '.ea-copy-hidden')); await writeFile(path.join(f.driveRoot, '.ea-copy-hidden', 'Project.ea.json'), await readFile(state.files.project));
  const library = await new ProjectLibrary(path.join(f.root, 'library.json'), { driveProjects: f.store }).load(); let list = await library.list(); assert.equal(list.projects.length, 1); const id = list.projects[0].id; assert.match(id, /^d-[a-f0-9]{32}$/);
  const model = await library.forModel(); assert.equal(model.projects[0].storage, 'google-drive'); assert.ok(!JSON.stringify(model).includes(f.root));
  const context = { workspace: f.w, projectLibrary: library, access: {}, target: 'workspace' }; await executeProjectTool('open_project', { project_id: id }, context); assert.equal(f.w.snapshot().files.project, state.files.project);
  list = await library.list(state.files.project); assert.equal(list.projects.length, 1); assert.equal(list.projects[0].current, true); assert.equal(list.projects[0].storage, 'google-drive');
  const restored = new ProjectWorkspace(); await (await new ProjectLibrary(library.file, { driveProjects: f.store }).load()).restore(restored); assert.equal(restored.snapshot().files.project, state.files.project);
  await assert.rejects(f.store.fileFor('d-unknown'), /unavailable/);
});
test('whole-project copy preserves original bytes, notes, backups and portable internal/external linked files', async t => {
  const f = await fixture(t), id = 'T-02', external = path.join(f.root, 'Simulation.cas'), internal = path.join(f.state.folder, 'Results.xlsx');
  await writeFile(external, Buffer.alloc(1024 * 1024, 7)); await writeFile(internal, 'synthetic spreadsheet');
  await f.w.changeItemRecord(id, 'add-note', { text: 'Evidence for the prototype.' }); await f.w.linkFiles(id, [external, internal]); await f.w.linkFiles('T-03', [external]);
  const before = { project: await readFile(f.state.files.project), csv: await readFile(f.state.files.register), external: await readFile(external) };
  const result = await f.w.copyTo(f.driveRoot, 'Portable project', { expectedRevision: f.w.revision, includeLinkedFiles: true }); assert.equal(result.copiedExternalFiles, 1);
  assert.deepEqual(await readFile(f.state.files.project), before.project); assert.deepEqual(await readFile(f.state.files.register), before.csv); assert.deepEqual(await readFile(external), before.external);
  const copied = await new ProjectWorkspace().openFile(result.projectFile), record = copied.project.itemRecords[id], linked = record.files.find(file => file.name === 'Simulation.cas');
  assert.equal(record.notes[0].text, 'Evidence for the prototype.'); assert.ok(linked.path.startsWith('Linked files')); assert.equal(copied.project.itemRecords['T-03'].files[0].path, linked.path); assert.deepEqual(await readFile(path.join(result.folder, linked.path)), before.external);
  assert.deepEqual(await readFile(copied.files.register), before.csv); assert.ok((await readdir(path.join(result.folder, 'Backups'))).length > 0); assert.ok(!(await readdir(result.folder)).includes('.ea-copy-owner'));
  assert.equal(f.w.snapshot().folder, f.state.folder); assert.equal((await readdir(f.driveRoot)).filter(name => name.startsWith('.ea-copy-')).length, 0);
});
test('copy rejects existing destinations, recursive placement, stale revisions and a source write lock without overwriting', async t => {
  const f = await fixture(t), existing = path.join(f.driveRoot, 'Existing'); await mkdir(existing); await writeFile(path.join(existing, 'sentinel.txt'), 'keep');
  await assert.rejects(f.w.copyTo(f.driveRoot, 'Existing'), /already exists/); assert.equal(await readFile(path.join(existing, 'sentinel.txt'), 'utf8'), 'keep');
  const nested = path.join(f.state.folder, 'Nested'); await mkdir(nested); await assert.rejects(f.w.copyTo(nested, 'Bad'), /outside the current project/);
  await assert.rejects(f.w.copyTo(f.driveRoot, 'Stale', { expectedRevision: f.w.revision - 1 }), /out of date/);
  await writeFile(path.join(f.state.folder, '.ea-write.lock'), 'test'); await assert.rejects(f.w.copyTo(f.driveRoot, 'Locked'), /Another save/);
  assert.deepEqual(await readdir(f.driveRoot), ['Existing']);
});
test('missing linked files stop a portable copy cleanly, while explicit exclusion retains the original references', async t => {
  const f = await fixture(t), file = path.join(f.root, 'Missing.cas'); await writeFile(file, 'test'); await f.w.linkFiles('T-02', [file]); await rename(file, path.join(f.root, 'Moved.cas'));
  await assert.rejects(f.w.copyTo(f.driveRoot, 'Failed'), /Missing.cas.*unavailable/); assert.deepEqual(await readdir(f.driveRoot), []);
  const result = await f.w.copyTo(f.driveRoot, 'References only', { includeLinkedFiles: false }); assert.equal(result.copiedExternalFiles, 0);
  const metadata = JSON.parse(await readFile(result.projectFile, 'utf8')); assert.equal(metadata.itemRecords['T-02'].files[0].path, file);
});
test('a source edit during copy and a destination appearing before publication both fail without replacing existing data', async t => {
  const f = await fixture(t), metadata = JSON.parse(await readFile(f.state.files.project, 'utf8'));
  await assert.rejects(copyProjectFolder({ source: f.state.folder, parent: f.driveRoot, name: 'Changed', metadata, verifySource: async () => writeFile(f.state.files.register, 'Changed outside') }), /changed while copying/);
  assert.deepEqual(await readdir(f.driveRoot), []);
  await assert.rejects(copyProjectFolder({ source: f.state.folder, parent: f.driveRoot, name: 'Occupied', metadata, verifySource: async () => { await mkdir(path.join(f.driveRoot, 'Occupied')); await writeFile(path.join(f.driveRoot, 'Occupied', 'sentinel'), 'keep'); } }), /destination folder was created/);
  assert.equal(await readFile(path.join(f.driveRoot, 'Occupied', 'sentinel'), 'utf8'), 'keep'); assert.deepEqual(await readdir(f.driveRoot), ['Occupied']);
});
test('copy upgrades only the new metadata and keeps source schema and register bytes intact', async t => {
  const f = await fixture(t), metadata = JSON.parse(await readFile(f.state.files.project, 'utf8')); metadata.schemaVersion = 3; delete metadata.itemRecords; delete metadata.fileTypes; const old = JSON.stringify(metadata); await writeFile(f.state.files.project, old); const csv = await readFile(f.state.files.register);
  await f.w.reload(); const result = await f.w.copyTo(f.driveRoot, 'Upgraded copy'); assert.equal(await readFile(f.state.files.project, 'utf8'), old); assert.deepEqual(await readFile(f.state.files.register), csv); assert.equal(JSON.parse(await readFile(result.projectFile, 'utf8')).schemaVersion, 4);
  const reopened = await new ProjectWorkspace().openFile(result.projectFile); assert.equal(reopened.result.errors, 0); assert.equal(createHash('sha256').update(await readFile(reopened.files.register)).digest('hex'), createHash('sha256').update(csv).digest('hex'));
});
