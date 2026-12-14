import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { ProjectWorkspace } from '../lib/workspace.mjs';
import { ProjectLibrary } from '../lib/project-library.mjs';
import { executeProjectTool, projectToolDefinitions, validateToolArguments } from '../lib/tools.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'ea-library-test-'));
  t.after(async () => { if (path.dirname(path.resolve(root)) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('ea-library-test-')) throw Error('Refusing cleanup outside this test folder'); await rm(root, { recursive: true, force: true }); });
  const workspace = new ProjectWorkspace(), file = path.join(root, 'state', 'project-library.json');
  const library = await new ProjectLibrary(file).load();
  const a = await workspace.create(root, { name: 'Project Alpha' }); const aId = await library.remember(a);
  const b = await workspace.create(root, { name: 'Project Beta' }); const bId = await library.remember(b);
  return { root, file, workspace, library, a, b, aId, bId };
}

test('saved selection survives restart, deduplicates paths and restores without rewriting project files', async t => {
  const f = await fixture(t), original = await readFile(f.a.files.register);
  await f.library.open(f.workspace, f.aId);
  const loaded = await new ProjectLibrary(f.file).load(), workspace = new ProjectWorkspace(); await loaded.restore(workspace);
  assert.equal(workspace.snapshot().project.name, 'Project Alpha'); assert.equal(loaded.state.lastProjectId, f.aId);
  assert.deepEqual((await loaded.list(workspace.snapshot().files.project)).projects.map(p => p.id), [f.aId, f.bId]);
  assert.equal((await loaded.list(workspace.snapshot().files.project)).projects[0].current, true);
  assert.deepEqual(await readFile(f.a.files.register), original);
});

test('unavailable last project stays listed and another saved project can be selected', async t => {
  const f = await fixture(t); await rm(f.b.files.project);
  const loaded = await new ProjectLibrary(f.file).load(), workspace = new ProjectWorkspace(); await loaded.restore(workspace);
  assert.equal(workspace.snapshot(), null); assert.match(loaded.restoreError, /Project Beta/);
  const list = await loaded.list(); assert.equal(list.projects.length, 2); assert.equal(list.projects.find(p => p.id === f.bId).available, false);
  await loaded.open(workspace, f.aId); assert.equal(workspace.snapshot().project.name, 'Project Alpha'); assert.equal(loaded.restoreError, null);
  await assert.rejects(loaded.open(workspace, f.bId), e => e.code === 'project_unavailable'); assert.equal(workspace.snapshot().project.name, 'Project Alpha');
});

test('model project selection uses known opaque IDs, avoids choosers and excludes local paths', async t => {
  const f = await fixture(t); let chooserCalls = 0;
  const context = { workspace: f.workspace, projectLibrary: f.library, access: { chooseProjectFile: async () => { chooserCalls++; throw Error('Unexpected chooser'); } }, target: 'workspace' };
  const listed = await executeProjectTool('list_projects', {}, context);
  assert.equal(listed.result.projects.length, 2); assert.ok(!JSON.stringify(listed.result).includes(f.root));
  await executeProjectTool('open_project', { project_id: f.aId }, context);
  assert.equal(f.workspace.snapshot().project.name, 'Project Alpha'); assert.equal(chooserCalls, 0);
  await assert.rejects(executeProjectTool('open_project', { project_id: f.root }, context), e => e.code === 'project_not_found');
  assert.throws(() => validateToolArguments('open_project', { path: f.a.files.project }, projectToolDefinitions(true)), /invalid tool arguments/);
});

test('corrupt project lists are preserved and do not prevent opening a project for the session', async t => {
  const f = await fixture(t); const original = '{unreadable project list'; await writeFile(f.file, original);
  const loaded = await new ProjectLibrary(f.file).load(); assert.match(loaded.warning, /preserved/);
  await loaded.remember(f.a); assert.equal((await loaded.list()).projects.length, 1); assert.equal(await readFile(f.file, 'utf8'), original);
});

test('failed library writes report partial persistence and queued selections retain both entries', async t => {
  const f = await fixture(t), otherFile = path.join(f.root, 'blocked.json'), blocked = await new ProjectLibrary(otherFile).load();
  await mkdir(otherFile); await blocked.remember(f.a); assert.match(blocked.warning, /could not be saved/); assert.equal((await blocked.list()).projects[0].name, 'Project Alpha');
  await Promise.all([f.library.remember(f.a), f.library.remember(f.b)]);
  const saved = JSON.parse(await readFile(f.file, 'utf8')); assert.equal(saved.projects.length, 2); assert.equal(saved.lastProjectId, f.bId);
});
