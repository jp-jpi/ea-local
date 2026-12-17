import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, lstat, realpath, open, unlink } from 'node:fs/promises';
import { AppError } from './openai.mjs';
import { cleanTeams, cleanAssignment, assignmentFromOwner, defaultAssignment, assignmentsForSetup } from './teams.mjs';
import { getSample, validateProject, taskChangeErrors, itemBatchErrors } from './project.mjs';
import { CALENDAR, ITEM_TYPES, hierarchyProject, storedProject, migrateFlatTasks, migrateReportingDates } from './hierarchy.mjs';
import { ganttDocument } from './gantt.mjs';
import { readItemRecords, fileTypes, customFileType, linkedFilePath, modelProject, canOpenLinkedFile } from './item-records.mjs';
import { copyProjectFolder } from './project-copy.mjs';

export const FILES = Object.freeze({ project: 'Project.ea.json', register: 'Task Register.csv', gantt: 'Gantt.html', validation: 'Validation.json' });
export const HEADERS = ['Number', 'Task ID', 'Parent ID', 'Task', 'Owner', 'Type', 'Reporting date', 'Start', 'Finish', 'Progress (%)', 'Depends on'];
const V2_HEADERS = HEADERS.filter(h => h !== 'Reporting date');
const OLD_HEADERS = ['Task ID', 'Task', 'Owner', 'Type', 'Start', 'Finish', 'Progress (%)', 'Depends on'];
const MAX_BYTES = 2 * 1024 * 1024, MAX_TASKS = 500;
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = (message, status = 400, fields) => { const error = new AppError(message, status, fields ? 'task_validation_error' : 'project_file_error'); if (fields) error.fields = fields; throw error; };
const invalid = (field, message, status = 422) => fail(message, status, { [field]: message });
const escapeCell = value => { let text = String(value ?? ''); if (/^[=+\-@\t\r']/.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; };
const unescapeCell = value => /^'[=+\-@\t\r']/.test(value) ? value.slice(1) : value;
export function parseCsv(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) fail('The register exceeds the 2 MB limit.');
  text = text.replace(/^\uFEFF/, '');
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') { quoted = false; closed = true; } else field += c; continue; }
    if (c === '"') { if (field || closed) fail('Malformed CSV: unexpected quote.'); quoted = true; }
    else if (c === ',') { row.push(field); field = ''; closed = false; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); if (row.some(x => x !== '')) rows.push(row); row = []; field = ''; closed = false; }
    else { if (closed) fail('Malformed CSV: characters follow a closing quote.'); field += c; }
  }
  if (quoted) fail('Malformed CSV: a quoted field was not closed.');
  if (field || row.length || closed) { row.push(field); if (row.some(x => x !== '')) rows.push(row); }
  const matches = headers => rows[0]?.length === headers.length && headers.every((h, i) => rows[0][i] === h);
  const legacy = matches(OLD_HEADERS), format = legacy ? 1 : matches(V2_HEADERS) ? 2 : 3, headers = legacy ? OLD_HEADERS : format === 2 ? V2_HEADERS : HEADERS;
  if (!matches(headers)) fail(`The register headers must be: ${HEADERS.join(', ')}. Older EA registers are also supported.`);
  if (rows.length - 1 > MAX_TASKS) fail(`This version supports up to ${MAX_TASKS} items.`);
  const tasks = rows.slice(1).map((cells, i) => {
    if (cells.length !== headers.length) fail(`CSV row ${i + 2} has ${cells.length} columns; expected ${headers.length}.`);
    const values = Object.fromEntries(headers.map((h, j) => [h, unescapeCell(cells[j])]));
    const raw = values['Progress (%)'].trim().replace(/%$/, '');
    const type = values.Type.toLowerCase();
    return { id: values['Task ID'], parentId: legacy ? null : values['Parent ID'] || null, title: values.Task, owner: values.Owner, type, ...(type === 'milestone' && format === 3 ? { reportingDate: values['Reporting date'] } : {}), start: values.Start, finish: values.Finish,
      progress: raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) / 100 : null, dependsOn: values['Depends on'].split(';').map(x => x.trim()).filter(Boolean) };
  });
  Object.defineProperties(tasks, { legacy: { value: legacy }, format: { value: format } }); return tasks;
}
export function registerCsv(tasks) {
  const rows = [HEADERS, ...hierarchyProject({ tasks }).tasks.map(t => [t.number, t.id, t.parentId || '', t.title, t.owner, t.type, t.type === 'milestone' ? t.reportingDate : '', t.type === 'milestone' ? '' : t.start, t.type === 'milestone' ? '' : t.finish,
    Number.isFinite(t.progress) ? Number((t.progress * 100).toFixed(6)) : '', (t.dependsOn ?? []).join('; ')])];
  return '\uFEFF' + rows.map(row => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}
export const inspectProject = validateProject;
function safeName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 120) fail('Enter a project name between 1 and 120 characters.');
  const folder = name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '').slice(0, 80);
  if (!folder || /^\.+$/.test(folder) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(folder)) fail('Choose a different project name for the Windows folder.');
  return folder;
}
async function regularFile(file, optional = false) {
  try { const info = await lstat(file); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) fail(`The managed file is not a regular file under 2 MB: ${path.basename(file)}.`); }
  catch (error) { if (optional && error.code === 'ENOENT') return false; throw error; } return true;
}
async function fingerprint(folder) {
  const result = {}; for (const key of ['project', 'register']) { const file = path.join(folder, FILES[key]); await regularFile(file); result[key] = hash(await readFile(file)); } return result;
}
async function replaceFile(file, contents) {
  await regularFile(file, true); const temp = path.join(path.dirname(file), `.ea-${randomUUID()}.tmp`), handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(contents, 'utf8'); await handle.sync(); } finally { await handle.close(); }
  try { await rename(temp, file); } catch (error) { await unlink(temp).catch(() => {}); throw error; }
}
async function backupFolder(folder) {
  const backups = path.join(folder, 'Backups'); try { await mkdir(backups); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const info = await lstat(backups); if (!info.isDirectory() || info.isSymbolicLink() || path.dirname(await realpath(backups)) !== folder) fail('Backups must be a regular folder inside this project.');
  return backups;
}
const manifestFor = project => ({ schemaVersion: project.teams ? 5 : 4, ...(project.teams ? { teams: project.teams, assignments: Object.fromEntries(project.tasks.map(t => [t.id, t.assignment || null])) } : {}), id: project.id, name: project.name, description: project.description, calendar: CALENDAR, register: FILES.register, itemRecords: project.itemRecords || {}, fileTypes: project.fileTypes || [] });
export class ProjectWorkspace {
  constructor() { this.active = null; this.revision = 0; this.queue = Promise.resolve(); }
  perform(action) { const next = this.queue.catch(() => {}).then(action); this.queue = next; return next; }
  requireActive() { if (!this.active) fail('Create or open a project first.'); return this.active; }
  checkRevision(expected) { if (expected !== undefined && expected !== this.revision) fail('This view is out of date. Reload the project view before editing.', 409); }
  isDirty() { return Boolean(this.active?.dirty); }
  snapshot() {
    if (!this.active) return null;
    const { project, folder, dirty, artifactError, migrationNote, savedAt, needsUpgrade } = this.active;
    return { project: hierarchyProject(project), folder, files: Object.fromEntries(Object.entries(FILES).map(([key, filename]) => [key, path.join(folder, filename)])), dirty, revision: this.revision,
      artifactError: artifactError || null, migrationNote: migrationNote || null, needsUpgrade: Boolean(needsUpgrade), autosave: true, savedAt: savedAt || null, fileTypes: fileTypes(project), result: inspectProject(project) };
  }
  forModel() { const s = this.snapshot(); if (!s) fail('Create or open a project first.'); return { project: modelProject(s.project), dirty: s.dirty, revision: s.revision, autosave: true, validation: s.result, savedFiles: Object.values(FILES), artifactError: s.artifactError, migrationNote: s.migrationNote }; }
  async create(parent, { name, description = '', sampleId = null, teams } = {}) {
    return this.perform(async () => {
      if (this.isDirty()) fail('Save or reload the current changes before creating another project.', 409);
      const basename = safeName(name); if (typeof description !== 'string' || description.length > 2000) fail('The description must be no more than 2,000 characters.');
      let tasks = sampleId ? getSample(sampleId).tasks : [];
      if (teams !== undefined) { try { teams = cleanTeams(teams); } catch (error) { invalid('teams', error.message); } tasks = tasks.map(t => ({ ...t, assignment: defaultAssignment(teams) })); }
      if (!path.isAbsolute(parent)) fail('Choose an absolute parent folder.');
      const root = await realpath(parent), folder = path.join(root, basename); if (path.dirname(folder) !== root) fail('The project folder must stay inside the chosen parent.');
      try { await mkdir(folder); } catch (error) { if (error.code === 'EEXIST') fail('A folder with that project name already exists. Open it or choose another name.', 409); throw error; }
      const project = storedProject({ id: randomUUID(), name: name.trim(), description: description.trim(), version: 'local-4', calendar: CALENDAR, tasks, ...(teams ? { teams } : {}), itemRecords: {}, fileTypes: [] });
      const csv = registerCsv(project.tasks);
      await writeFile(path.join(folder, FILES.project), JSON.stringify(manifestFor(project), null, 2) + '\n', { flag: 'wx' });
      await writeFile(path.join(folder, FILES.register), csv, { flag: 'wx' });
      this.active = { folder, project, dirty: false, schemaVersion: project.teams ? 5 : 4, fingerprint: await fingerprint(folder), savedAt: new Date().toISOString() }; this.revision++;
      await this.writeArtifacts(csv); return this.snapshot();
    });
  }
  async openFile(selectedFile, { discard = false } = {}) {
    return this.perform(async () => {
      if (this.isDirty() && !discard) fail('Save the current changes before opening another project.', 409);
      if (!path.isAbsolute(selectedFile) || ![FILES.project, FILES.register].includes(path.basename(selectedFile))) fail(`Choose ${FILES.project} or ${FILES.register} from an EA project folder.`);
      const folder = await realpath(path.dirname(selectedFile)), before = await fingerprint(folder);
      let metadata; try { metadata = JSON.parse(await readFile(path.join(folder, FILES.project), 'utf8')); } catch { fail('The project file is not readable JSON. No files were changed.'); }
      if (![1, 2, 3, 4, 5].includes(metadata.schemaVersion) || typeof metadata.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(metadata.id) || typeof metadata.name !== 'string' || !metadata.name.trim() || metadata.name.length > 120 || typeof metadata.description !== 'string' || metadata.description.length > 2000 || metadata.register !== FILES.register || ![CALENDAR, 'Monday–Friday; no holidays'].includes(metadata.calendar)) fail('The project file has an unsupported structure or calendar. No files were changed.');
      const parsed = parseCsv(await readFile(path.join(folder, FILES.register), 'utf8'));
      if (parsed.legacy && parsed.length >= MAX_TASKS) fail('This older register needs one additional milestone row. Reduce it below 500 rows before upgrading.');
      let tasks = parsed.legacy && parsed.length ? migrateFlatTasks(parsed) : parsed;
      if (parsed.format < 3) tasks = migrateReportingDates(tasks);
      let teams;
      if (metadata.schemaVersion === 5) {
        try { teams = cleanTeams(metadata.teams); } catch (error) { fail(`The saved teams are invalid: ${error.message}`); }
        const assignments = metadata.assignments;
        if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments) || Object.keys(assignments).length > MAX_TASKS) fail('The saved item assignments are invalid.');
        tasks = tasks.map(t => ({ ...t, assignment: structuredClone(Object.hasOwn(assignments, t.id) ? assignments[t.id] : null) }));
      }
      const after = await fingerprint(folder); if (JSON.stringify(before) !== JSON.stringify(after)) fail('The project files changed while opening them. Try again.', 409);
      this.active = { folder, project: { id: metadata.id, name: metadata.name, description: metadata.description, calendar: CALENDAR, version: teams ? 'local-5' : 'local-4', tasks, ...(teams ? { teams } : {}), ...readItemRecords(metadata) }, schemaVersion: metadata.schemaVersion, fingerprint: after,
        dirty: false, needsUpgrade: parsed.format < 3 || ![4, 5].includes(metadata.schemaVersion), savedAt: (await lstat(path.join(folder, FILES.register))).mtime.toISOString(),
        migrationNote: parsed.format < 3 ? `${parsed.legacy ? 'Existing rows, including former point milestones, are preserved as tasks inside “Imported work”. ' : ''}Milestone reporting dates were carried forward from the latest existing scheduled dates where available. Review these dates; empty milestones need a reporting date. Your next accepted change upgrades the files automatically; the original CSV and project metadata are backed up.` : null };
      this.revision++; return this.snapshot();
    });
  }
  async reload({ discard = false } = {}) { return this.openFile(path.join(this.requireActive().folder, FILES.project), { discard }); }
  async copyTo(parent, name, { includeLinkedFiles = true, expectedRevision } = {}) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const state = this.requireActive(), lock = path.join(state.folder, '.ea-write.lock');
      const verifySource = async () => { if (JSON.stringify(await fingerprint(state.folder)) !== JSON.stringify(state.fingerprint)) fail('The project was edited outside this window. Refresh from disk before copying.', 409); };
      let handle; try { handle = await open(lock, 'wx'); } catch { fail('Another save or copy may be in progress. Try again when it finishes.', 409); }
      try { await verifySource(); return await copyProjectFolder({ source: state.folder, parent, name: safeName(name || state.project.name), metadata: manifestFor(state.project), includeLinkedFiles, verifySource }); }
      finally { await handle.close(); await unlink(lock).catch(() => {}); }
    });
  }
  prepareTask(mode, task, base = this.requireActive().project, validate = true) {
    if (!task || typeof task !== 'object' || Array.isArray(task)) fail('Item fields are required.');
    if (!['create', 'update'].includes(mode)) fail('Choose create or update.');
    const id = mode === 'create' && !task.id ? `R-${randomUUID().slice(0, 8).toUpperCase()}` : task.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) invalid('id', 'The item identifier is invalid.');
    const index = base.tasks.findIndex(t => t.id === id);
    if (mode === 'create' && index >= 0) invalid('id', 'That identifier is already in use.', 409);
    if (mode === 'update' && index < 0) invalid('id', 'This item was not found. Reload the project.', 404);
    if (mode === 'create' && base.tasks.length >= MAX_TASKS) fail(`This version supports up to ${MAX_TASKS} items.`);
    const result = index >= 0 ? structuredClone(base.tasks[index]) : { id, title: '', owner: '', type: 'task', parentId: null, start: '', finish: '', progress: 0, dependsOn: [] };
    for (const [key, limit] of [['title', 300], ['owner', 150], ['type', 20], ['reportingDate', 10], ['start', 10], ['finish', 10]]) {
      if (task[key] == null) continue; if (typeof task[key] !== 'string' || task[key].length > limit) invalid(key, `Enter text no longer than ${limit} characters.`); result[key] = task[key].trim();
    }
    if (Object.hasOwn(task, 'parentId')) { if (task.parentId !== null && typeof task.parentId !== 'string') invalid('parentId', 'Choose a parent item.'); result.parentId = task.parentId || null; }
    if (!ITEM_TYPES.includes(result.type)) invalid('type', 'Choose milestone, task, or subtask.');
    if (task.progress != null) { if (!Number.isFinite(task.progress) || task.progress < 0 || task.progress > 1) invalid('progress', 'Enter progress between 0% and 100%.'); result.progress = Number((task.progress * 100).toFixed(6)) / 100; }
    if (task.dependsOn != null) { if (!Array.isArray(task.dependsOn) || task.dependsOn.length > MAX_TASKS || task.dependsOn.some(x => typeof x !== 'string')) invalid('dependsOn', 'Choose valid predecessors.'); result.dependsOn = [...new Set(task.dependsOn)]; }
    if (!base.teams && Object.hasOwn(task, 'assignment')) invalid('assignment', 'Set up project teams before assigning this item.');
    if (base.teams) {
      try {
        if (Object.hasOwn(task, 'assignment')) result.assignment = cleanAssignment(base.teams, task.assignment);
        else if (typeof task.owner === 'string' && task.owner.trim() && task.owner.trim() !== (index >= 0 ? base.tasks[index].owner : '')) result.assignment = assignmentFromOwner(base.teams, task.owner);
        else if (mode === 'create') result.assignment = defaultAssignment(base.teams, base.tasks.find(t => t.id === result.parentId)?.assignment?.teamId);
      } catch (error) { invalid('assignment', error.message); }
    }
    if (validate) { const fields = taskChangeErrors(base, result, mode); if (Object.keys(fields).length) fail('Correct the highlighted fields before saving this item.', 422, fields); }
    const next = structuredClone(base); if (index >= 0) next.tasks[index] = result; else next.tasks.push(result); return storedProject(next);
  }
  async saveTeams(teams, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const project = structuredClone(this.requireActive().project);
      try {
        project.teams = cleanTeams(teams);
        project.tasks = assignmentsForSetup(this.requireActive().project, project.teams);
      } catch (error) { invalid('teams', error.message); }
      return this.persist(project);
    });
  }
  async setTask(mode, task, expectedRevision) {
    return this.saveTask(mode, task, expectedRevision);
  }
  async saveTask(mode, task, expectedRevision) {
    return this.perform(async () => { this.checkRevision(expectedRevision); const project = this.prepareTask(mode, task); return this.persist(project); });
  }
  async addItems(items, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision);
      const original = this.requireActive().project;
      if (!Array.isArray(items) || !items.length || items.length > MAX_TASKS) fail('Add at least one item, within the 500-item project limit.');
      let next = structuredClone(original);
      for (const item of items) {
        if (!item || typeof item.id !== 'string') fail('Each new item needs a unique identifier.');
        try { next = this.prepareTask('create', item, next, false); }
        catch (error) { if (error.fields) error.fields = { [item.id]: error.fields }; throw error; }
      }
      const addedIds = new Set(items.map(item => item.id));
      const fields = itemBatchErrors(original, next.tasks.filter(item => addedIds.has(item.id)));
      if (Object.keys(fields).length) fail('Correct the highlighted items. No additions were saved.', 422, fields);
      return this.persist(next);
    });
  }
  async removeTask(id, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const state = this.requireActive();
      if (!state.project.tasks.some(t => t.id === id)) fail('The item was not found.', 404);
      if (state.project.tasks.some(t => t.parentId === id)) fail('Remove or move the child items before removing this container.', 409);
      if (state.project.tasks.some(t => t.dependsOn.includes(id))) fail('Update the dependencies of other items before removing this one.', 409);
      const project = storedProject({ ...state.project, tasks: state.project.tasks.filter(t => t.id !== id) });
      if (project.itemRecords) delete project.itemRecords[id];
      return this.persist(project);
    });
  }
  itemRecord(id) {
    const state = this.requireActive();
    if (!state.project.tasks.some(item => item.id === id)) fail('This item was not found. Reload the project.', 404);
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) fail('Repair this item’s record ID in the CSV before adding notes or file links.');
    return Object.hasOwn(state.project.itemRecords || {}, id) ? state.project.itemRecords[id] : { notes: [], files: [] };
  }
  async changeItemRecord(id, action, data = {}, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const current = this.itemRecord(id), next = structuredClone(this.requireActive().project);
      const record = structuredClone(current), now = new Date().toISOString();
      if (['add-note', 'edit-note'].includes(action)) {
        if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 10000) invalid('note', 'Enter a note of up to 10,000 characters.');
        if (action === 'add-note') { if (record.notes.length >= 100) fail('This item already has 100 notes. Edit an existing note.'); record.notes.push({ id: randomUUID(), text: data.text.trim(), createdAt: now, updatedAt: now }); }
        else { const note = record.notes.find(note => note.id === data.noteId); if (!note) fail('This note no longer exists. Reload the item.', 404); note.text = data.text.trim(); note.updatedAt = now; }
      } else if (action === 'remove-note') {
        if (!record.notes.some(note => note.id === data.noteId)) fail('This note no longer exists.', 404);
        record.notes = record.notes.filter(note => note.id !== data.noteId);
      } else if (action === 'unlink-file') {
        if (!record.files.some(file => file.id === data.fileId)) fail('This file link no longer exists.', 404);
        record.files = record.files.filter(file => file.id !== data.fileId);
      } else fail('That item-record operation is unavailable.');
      (next.itemRecords ??= {})[id] = record;
      return this.persist(next);
    });
  }
  async addFileType(name, extensions, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const next = structuredClone(this.requireActive().project), type = customFileType(name, extensions, randomUUID());
      if (fileTypes(next).some(existing => existing.name.toLowerCase() === type.name.toLowerCase())) fail('A file type with that name already exists.');
      if ((next.fileTypes?.length || 0) >= 30) fail('This project already has 30 custom file types.');
      (next.fileTypes ??= []).push(type); return this.persist(next);
    });
  }
  async linkFiles(id, paths, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const record = structuredClone(this.itemRecord(id)), state = this.requireActive();
      if (!Array.isArray(paths) || !paths.length || paths.length > 100) fail('Select between 1 and 100 existing files.');
      const comparison = file => process.platform === 'win32' ? file.toLowerCase() : file;
      const known = new Set(record.files.map(file => comparison(linkedFilePath(state.folder, file.path))));
      for (const selected of paths) {
        if (typeof selected !== 'string' || !path.isAbsolute(selected) || /[\x00-\x1f]/.test(selected)) fail('Choose an existing file using the file picker.');
        let resolved;
        try { const info = await lstat(selected); if (!info.isFile() || info.isSymbolicLink()) fail('Select a regular file. Folders and shortcuts to filesystem links are not supported.'); resolved = await realpath(selected); }
        catch (error) { if (error instanceof AppError) throw error; fail('A selected file is unavailable. Select the file again.'); }
        if (known.has(comparison(resolved))) continue;
        const relative = path.relative(state.folder, resolved), inside = relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
        record.files.push({ id: randomUUID(), name: path.basename(resolved), path: inside ? relative : resolved, addedAt: new Date().toISOString() }); known.add(comparison(resolved));
      }
      if (record.files.length > 100) fail('An item supports up to 100 file links.');
      if (JSON.stringify(record) === JSON.stringify(this.itemRecord(id))) return this.snapshot();
      const next = structuredClone(state.project); (next.itemRecords ??= {})[id] = record; return this.persist(next);
    });
  }
  async linkedFileFor(id, fileId, reveal = false) {
    const state = this.requireActive(), file = this.itemRecord(id).files.find(file => file.id === fileId);
    if (!file) fail('This file link no longer exists. Reload the item.', 404);
    const resolved = linkedFilePath(state.folder, file.path);
    try { const info = await lstat(resolved); if (!info.isFile() || info.isSymbolicLink()) throw Error('Not a regular file'); }
    catch { fail('The linked file is unavailable. It may have moved or been renamed. Unlink it and select its current location.', 404); }
    if (!reveal && !canOpenLinkedFile(resolved)) fail('This file can be linked, but cannot be launched from Executive Assistant. Use Show in folder.');
    return resolved;
  }
  async writeArtifacts(csv) {
    const state = this.requireActive(), generatedAt = new Date().toISOString(), sourceHash = hash(csv), result = inspectProject(state.project);
    try {
      await replaceFile(path.join(state.folder, FILES.gantt), ganttDocument(state.project, result, sourceHash, generatedAt));
      await replaceFile(path.join(state.folder, FILES.validation), JSON.stringify({ generatedAt, sourceFile: FILES.register, sourceHash, ...result }, null, 2) + '\n'); state.artifactError = null;
    } catch { state.artifactError = 'The register is saved, but the Gantt or validation export could not be refreshed. Close those files and save again.'; }
  }
  async save(expectedRevision) { return this.perform(async () => { this.checkRevision(expectedRevision); return this.persist(this.requireActive().project); }); }
  async persist(nextProject) {
    const state = this.requireActive(), project = storedProject(nextProject), lock = path.join(state.folder, '.ea-write.lock');
    let handle; try { handle = await open(lock, 'wx'); } catch (error) { if (error.code === 'EEXIST') fail('Another save may be in progress. No register changes were written. Inspect .ea-write.lock if a previous run stopped.', 409); throw error; }
    try {
      const current = await fingerprint(state.folder);
      if (JSON.stringify(current) !== JSON.stringify(state.fingerprint)) fail('The project or CSV was edited outside this window. Use Files and recovery → Refresh from disk first; those changes have not been overwritten.', 409);
      const csv = registerCsv(project.tasks), metadataText = JSON.stringify(manifestFor(project), null, 2) + '\n';
      if (Buffer.byteLength(csv) > MAX_BYTES) fail('The exported task register exceeds the 2 MB limit. Reduce the number of selected members or items before saving.');
      if (Buffer.byteLength(metadataText) > MAX_BYTES) fail('Project notes and file links exceed the 2 MB metadata limit. Shorten the note or remove unused links.');
      const csvChanged = hash(csv) !== current.register;
      if (csvChanged) {
        const backups = await backupFolder(state.folder);
        await writeFile(path.join(backups, `Task Register-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}.csv`), await readFile(path.join(state.folder, FILES.register)), { flag: 'wx' });
        if (JSON.stringify(await fingerprint(state.folder)) !== JSON.stringify(current)) fail('The files changed during save. Refresh from disk before retrying.', 409);
        await replaceFile(path.join(state.folder, FILES.register), csv);
      }
      // CSV headers identify the new register format even if metadata refresh needs a retry.
      let metadataError = null, projectHash = current.project;
      if (hash(metadataText) !== current.project) {
        try {
          const backups = await backupFolder(state.folder);
          await writeFile(path.join(backups, `Project-${state.schemaVersion !== (project.teams ? 5 : 4) ? 'before-upgrade-' : ''}${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.json`), await readFile(path.join(state.folder, FILES.project)), { flag: 'wx' });
          if (JSON.stringify(await fingerprint(state.folder)) !== JSON.stringify({ project: current.project, register: hash(csv) })) fail('The files changed during save. Refresh from disk before retrying.', 409);
          await replaceFile(path.join(state.folder, FILES.project), metadataText); projectHash = hash(metadataText); state.schemaVersion = project.teams ? 5 : 4;
        }
        catch (error) { if (!csvChanged) throw error; metadataError = 'The register is saved, but notes, file links or project metadata could not be updated. Retry file updates to finish saving.'; }
      }
      state.project = project; state.dirty = false; state.needsUpgrade = state.schemaVersion !== (project.teams ? 5 : 4); state.savedAt = new Date().toISOString(); state.migrationNote = null;
      // Track the bytes this save wrote, not a later external editor's version.
      state.fingerprint = { project: projectHash, register: hash(csv) }; this.revision++;
      await this.writeArtifacts(csv); if (metadataError) state.artifactError = [metadataError, state.artifactError].filter(Boolean).join(' ');
      return this.snapshot();
    } catch (error) {
      if (['EACCES', 'EPERM', 'EBUSY'].includes(error.code)) fail('The register could not be written. Close it in Excel or another editor, check folder access, and try again.');
      throw error;
    } finally { await handle.close(); await unlink(lock).catch(() => {}); }
  }
  async fileFor(key) {
    const state = this.requireActive(); if (key === 'folder') return state.folder;
    if (!Object.hasOwn(FILES, key)) fail('That project file is not available.');
    const file = path.join(state.folder, FILES[key]); await regularFile(file); return file;
  }
}
