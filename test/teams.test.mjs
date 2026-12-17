import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises';
import { ProjectWorkspace, registerCsv } from '../lib/workspace.mjs';
import { teamSetup, assignmentLabel, assignmentError } from '../lib/teams.mjs';
import { executeProjectTool, projectToolDefinitions, validateToolArguments } from '../lib/tools.mjs';
import { findingTarget } from '../lib/finding-navigation.mjs';
import { DriveProjects } from '../lib/drive-projects.mjs';
import { createApplication } from '../server.mjs';

async function fixture(t, legacy = false) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ea-teams-test-'))), temp = await realpath(tmpdir());
  t.after(async () => { if (path.dirname(root) !== temp || !path.basename(root).startsWith('ea-teams-test-')) throw Error('Unsafe cleanup'); await rm(root, { recursive: true, force: true }); });
  const teams = [{ id: randomUUID(), name: 'Engineering', members: ['Alex', 'Sam', 'Jordan'].map(name => ({ id: randomUUID(), name })) }, { id: randomUUID(), name: 'Review', members: [] }];
  const w = new ProjectWorkspace(); const state = await w.create(root, { name: 'Team project', sampleId: 'baseline', ...(legacy ? {} : { teams }) });
  return { root, teams, w, state, assignment: (indices, team = 0) => ({ teamId: teams[team].id, mode: indices?.length ? 'members' : 'team', memberIds: (indices || []).map(i => teams[team].members[i].id) }) };
}
test('new project teams and whole/subset/individual assignments persist across reopening at every item level', async t => {
  const f = await fixture(t); assert.ok(f.w.snapshot().project.tasks.every(t => !assignmentError(f.teams, t.assignment)));
  await f.w.setTask('update', { id: 'M-01', assignment: f.assignment([0, 1]) });
  await f.w.setTask('update', { id: 'T-02', assignment: f.assignment([2]) });
  await f.w.addItems([{ id: 'S-TEAM', title: 'Child work', type: 'subtask', parentId: 'T-02', start: '2026-12-09', finish: '2026-12-11', progress: .6, dependsOn: [], assignment: f.assignment([], 1) }]);
  const reopened = await new ProjectWorkspace().openFile(f.state.files.project);
  assert.deepEqual(reopened.project.teams, f.teams);
  assert.deepEqual(reopened.project.tasks.find(t => t.id === 'M-01').assignment, f.assignment([0, 1]));
  assert.match(reopened.project.tasks.find(t => t.id === 'T-02').owner, /Engineering: Jordan/);
  assert.match(reopened.project.tasks.find(t => t.id === 'S-TEAM').owner, /Review \(whole team\)/);
  const metadata = JSON.parse(await readFile(f.state.files.project, 'utf8')); assert.equal(metadata.schemaVersion, 5); assert.ok(metadata.assignments['S-TEAM']);
  assert.match(await readFile(f.state.files.register, 'utf8'), /Engineering: Alex, Sam/);
});
test('invalid, empty and cross-team member selections reject the entire write and highlight assignment', async t => {
  const f = await fixture(t), before = await readFile(f.state.files.project), csv = await readFile(f.state.files.register), rev = f.w.revision;
  for (const assignment of [null, { ...f.assignment(), teamId: randomUUID() }, { ...f.assignment(), mode: 'members' }, { ...f.assignment([0]), teamId: f.teams[1].id }, { ...f.assignment([0]), memberIds: [f.teams[0].members[0].id, f.teams[0].members[0].id] }]) {
    await assert.rejects(f.w.setTask('update', { id: 'T-02', assignment }), e => Boolean(e.fields?.assignment));
  }
  await assert.rejects(f.w.addItems([{ id: 'M-BAD', title: 'Bad assignment', type: 'milestone', parentId: null, reportingDate: '2027-01-01', assignment: null }]), e => Boolean(e.fields?.['M-BAD']?.assignment));
  assert.deepEqual(await readFile(f.state.files.project), before); assert.deepEqual(await readFile(f.state.files.register), csv); assert.equal(f.w.revision, rev);
});
test('membership updates retain IDs and assignments, and prevent removal of assigned people or teams', async t => {
  const f = await fixture(t); await f.w.setTask('update', { id: 'T-02', assignment: f.assignment([0, 1]) });
  const next = structuredClone(f.teams); next[0].members.push({ id: randomUUID(), name: 'Taylor' }); next[0].members[0].name = 'Alex renamed';
  await f.w.saveTeams(next, f.w.revision); const s = f.w.snapshot(); assert.match(s.project.tasks.find(t => t.id === 'T-02').owner, /Alex renamed, Sam/);
  assert.equal(s.project.tasks.find(t => t.id === 'T-01').assignment.mode, 'team');
  assert.deepEqual(s.project.tasks.find(t => t.id === 'T-02').assignment.memberIds, f.assignment([0, 1]).memberIds);
  const removeMember = structuredClone(next); removeMember[0].members.splice(0, 1);
  await assert.rejects(f.w.saveTeams(removeMember), /Reassign.*Design the prototype/);
  await assert.rejects(f.w.saveTeams([next[1]]), /Reassign/);
  const duplicate = structuredClone(next); duplicate[0].members.push({ id: randomUUID(), name: 'SAM' }); await assert.rejects(f.w.saveTeams(duplicate), /already in/);
  await assert.rejects(f.w.saveTeams(next, f.w.revision - 1), /out of date/);
  assert.deepEqual(JSON.parse(await readFile(f.state.files.project, 'utf8')).teams, next);
});
test('legacy setup preserves owner names and item notes, makes backups, and does not change files merely on opening', async t => {
  const f = await fixture(t, true); await f.w.changeItemRecord('T-02', 'add-note', { text: 'Keep this evidence.' });
  const before = await readFile(f.state.files.project), csv = await readFile(f.state.files.register);
  await f.w.reload(); assert.equal(f.w.snapshot().project.teams, undefined); assert.deepEqual(await readFile(f.state.files.project), before);
  const teams = teamSetup(f.w.snapshot().project); assert.deepEqual(new Set(teams[0].members.map(m => m.name)), new Set(['Alex', 'Sam', 'Jordan']));
  await f.w.saveTeams(teams); const m = JSON.parse(await readFile(f.state.files.project, 'utf8')); assert.equal(m.schemaVersion, 5); assert.equal(m.itemRecords['T-02'].notes[0].text, 'Keep this evidence.');
  assert.equal(assignmentLabel(teams, m.assignments['T-02']), 'Project team: Sam');
  const backups = await readdir(path.join(f.state.folder, 'Backups')); assert.ok(backups.some(n => n.startsWith('Project-before-upgrade-')));
  assert.ok(await Promise.all(backups.filter(n => n.endsWith('.csv')).map(n => readFile(path.join(f.state.folder, 'Backups', n)))).then(a => a.some(b => b.equals(csv))));
});
test('external CSV items with missing assignment produce clickable findings and can be repaired without guessed members', async t => {
  const f = await fixture(t); const tasks = structuredClone(f.w.snapshot().project.tasks); tasks.push({ ...tasks[1], id: 'T-EXTERNAL', title: 'External row', dependsOn: [], progress: 0 });
  await writeFile(f.state.files.register, registerCsv(tasks)); const s = await f.w.reload();
  const finding = s.result.findings.find(x => x.taskId === 'T-EXTERNAL' && x.rule === 'ASSIGNMENT'); assert.ok(finding);
  assert.deepEqual(findingTarget(s.project, finding), { view: 'editor', itemId: 'T-EXTERNAL', field: 'assignment' });
  await f.w.setTask('update', { id: 'T-EXTERNAL', assignment: f.assignment([1]) }); assert.equal(f.w.snapshot().result.findings.some(x => x.rule === 'ASSIGNMENT'), false);
});
test('AI assignment tools use actual team/member IDs and reject unknown free-text owners', async t => {
  const f = await fixture(t), context = { workspace: f.w, access: {}, target: 'workspace' }, args = { task_id: '1.2', team_id: f.teams[0].id, member_ids: [f.teams[0].members[1].id] };
  validateToolArguments('assign_item', args, projectToolDefinitions(true)); await executeProjectTool('assign_item', args, context);
  assert.deepEqual(f.w.snapshot().project.tasks.find(t => t.id === 'T-02').assignment, f.assignment([1]));
  await assert.rejects(f.w.setTask('update', { id: 'T-02', owner: 'Invented person' }), /Select a team or existing members/);
  await f.w.setTask('update', { id: 'T-02', owner: 'Review' }); assert.equal(f.w.snapshot().project.tasks.find(t => t.id === 'T-02').assignment.teamId, f.teams[1].id);
  await assert.rejects(executeProjectTool('assign_item', { ...args, member_ids: [randomUUID()] }, context), /no longer/);
});
test('Drive copies preserve schema 5 rosters, stable assignments and notes and remain discoverable', async t => {
  const f = await fixture(t); await f.w.setTask('update', { id: 'T-02', assignment: f.assignment([0, 2]) }); await f.w.changeItemRecord('T-02', 'add-note', { text: 'Team evidence.' });
  const root = path.join(f.root, 'Drive projects'); await mkdir(root); const copied = await f.w.copyTo(root, 'Team copy');
  const s = await new ProjectWorkspace().openFile(copied.projectFile); assert.deepEqual(s.project.teams, f.teams); assert.deepEqual(s.project.tasks.find(t => t.id === 'T-02').assignment, f.assignment([0, 2])); assert.equal(s.project.itemRecords['T-02'].notes[0].text, 'Team evidence.');
  const drive = await new DriveProjects(path.join(f.root, 'drive-projects.json')).load(); await drive.configure(root); assert.equal((await drive.list()).projects[0].name, 'Team project');
});
test('HTTP wizard team setup and later roster edits validate before creation, enforce CSRF and stale revisions', async t => {
  const f = await fixture(t), app = await createApplication({ dataDir: path.join(f.root, 'app'), projectAccess: { chooseParent: async () => f.root } }); const origin = await app.listen(0);
  t.after(async () => { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); });
  const start = await fetch(origin + '/api/session'); const cookie = start.headers.get('set-cookie').split(';')[0], session = await start.json();
  const post = (route, data, csrf = session.csrf) => fetch(origin + '/api/workspace/' + route, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json', 'x-ea-csrf': csrf }, body: JSON.stringify(data) });
  const create = { name: 'Wizard teams', description: '', template: 'empty', teams: f.teams };
  assert.equal((await post('create', { ...create, teams: [] })).status, 422);
  assert.equal((await post('create', create, 'wrong')).status, 403);
  const created = await (await post('create', create)).json(); assert.deepEqual(created.workspace.project.teams, f.teams);
  assert.equal((await post('teams', { teams: f.teams, expectedRevision: created.workspace.revision - 1 })).status, 409);
  const roster = structuredClone(f.teams); roster[1].members.push({ id: randomUUID(), name: 'New reviewer' });
  const saved = await (await post('teams', { teams: roster, expectedRevision: created.workspace.revision })).json(); assert.deepEqual(saved.workspace.project.teams, roster);
  assert.equal(JSON.parse(await readFile(saved.workspace.files.project, 'utf8')).schemaVersion, 5);
});
