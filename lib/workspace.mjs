import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, lstat, realpath, open, unlink } from 'node:fs/promises';
import { AppError } from './openai.mjs';
import { getSample, validateProject, dateValue } from './project.mjs';
import { ganttDocument } from './gantt.mjs';

export const FILES = Object.freeze({ project: 'Project.ea.json', register: 'Task Register.csv', gantt: 'Gantt.html', validation: 'Validation.json' });
export const HEADERS = ['Task ID', 'Task', 'Owner', 'Type', 'Start', 'Finish', 'Progress (%)', 'Depends on'];
const hash = value => createHash('sha256').update(value).digest('hex');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TASKS = 500;
const fail = (message, status = 400) => { throw new AppError(message, status, 'project_file_error'); };
const escapeCell = value => { let text = String(value ?? ''); if (/^[=+\-@\t\r']/.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; };
const unescapeCell = value => /^'[=+\-@\t\r']/.test(value) ? value.slice(1) : value;

export function parseCsv(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) fail('The register exceeds the 2 MB file limit.');
  text = text.replace(/^\uFEFF/, '');
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
      continue;
    }
    if (c === '"') { if (field || closed) fail('Malformed CSV: unexpected quote.'); quoted = true; }
    else if (c === ',') { row.push(field); field = ''; closed = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); if (row.some(x => x !== '')) rows.push(row); row = []; field = ''; closed = false;
    } else { if (closed) fail('Malformed CSV: characters follow a closing quote.'); field += c; }
  }
  if (quoted) fail('Malformed CSV: a quoted field was not closed.');
  if (field || row.length || closed) { row.push(field); if (row.some(x => x !== '')) rows.push(row); }
  if (!rows.length || rows[0].length !== HEADERS.length || HEADERS.some((h, i) => rows[0][i] !== h)) fail(`The register headers must be: ${HEADERS.join(', ')}.`);
  if (rows.length - 1 > MAX_TASKS) fail(`This version supports up to ${MAX_TASKS} tasks per project.`);
  return rows.slice(1).map((cells, i) => {
    if (cells.length !== HEADERS.length) fail(`CSV row ${i + 2} has ${cells.length} columns; expected ${HEADERS.length}.`);
    const [id, title, owner, type, start, finish, progressText, dependencies] = cells.map(unescapeCell);
    const raw = progressText.trim().replace(/%$/, '');
    const progress = raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) / 100 : null;
    return { id, title, owner, type: type.toLowerCase(), start, finish, progress, dependsOn: dependencies.split(';').map(x => x.trim()).filter(Boolean) };
  });
}

export function registerCsv(tasks) {
  const rows = [HEADERS, ...tasks.map(t => [t.id, t.title, t.owner, t.type, t.start, t.finish, typeof t.progress === 'number' && Number.isFinite(t.progress) ? Number((t.progress * 100).toFixed(6)) : '', (t.dependsOn ?? []).join('; ')])];
  return '\uFEFF' + rows.map(row => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}

export function inspectProject(project) {
  if (project.tasks.length) return { ...validateProject(project), limitations: ['Monday–Friday calendar; no holidays.', 'Zero-lag finish-to-start dependencies only.', 'No resource-capacity, critical-path, baseline, closure-evidence, or EA workbook-format certification.'] };
  return { projectId: project.id, name: project.name, sourceVersion: 'local-1', status: 'REVIEW', taskCount: 0, errors: 0, warnings: 1, completion: null,
    completionBasis: 'Planned working-day weighted progress; excludes milestones. Reported progress is not verified completion evidence.',
    findings: [{ severity: 'warning', rule: 'EMPTY_DRAFT', taskId: null, message: 'This project is an empty draft. Add tasks to build its register and Gantt.' }], chart: null,
    limitations: ['Monday–Friday calendar; no holidays.', 'Zero-lag finish-to-start dependencies only.', 'No capacity or critical-path analysis.'] };
}

function safeName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 120) fail('Enter a project name between 1 and 120 characters.');
  const folder = name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '').slice(0, 80);
  if (!folder || /^\.+$/.test(folder) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(folder)) fail('Choose a different project name for the Windows folder.');
  return folder;
}

async function regularFile(file, optional = false) {
  try { const info = await lstat(file); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) fail(`The managed file is not a regular file under 2 MB: ${path.basename(file)}.`); }
  catch (error) { if (optional && error.code === 'ENOENT') return false; throw error; }
  return true;
}
async function fingerprint(folder) {
  const result = {};
  for (const key of ['project', 'register']) { const file = path.join(folder, FILES[key]); await regularFile(file); result[key] = hash(await readFile(file)); }
  return result;
}
async function replaceFile(file, contents) {
  await regularFile(file, true);
  const temp = path.join(path.dirname(file), `.ea-${randomUUID()}.tmp`);
  const handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(contents, 'utf8'); await handle.sync(); } finally { await handle.close(); }
  try { await rename(temp, file); } catch (error) { await unlink(temp).catch(() => {}); throw error; }
}

export class ProjectWorkspace {
  constructor() { this.active = null; this.revision = 0; this.queue = Promise.resolve(); }
  perform(action) { const next = this.queue.catch(() => {}).then(action); this.queue = next; return next; }
  requireActive() { if (!this.active) fail('Create or open a project first.'); return this.active; }
  checkRevision(expected) { if (expected !== undefined && expected !== this.revision) fail('This view is out of date. Reload the project view before editing.', 409); }
  isDirty() { return Boolean(this.active?.dirty); }
  snapshot() {
    if (!this.active) return null;
    const { project, folder, dirty, artifactError } = this.active;
    return { project: structuredClone(project), folder, files: Object.fromEntries(Object.entries(FILES).map(([key, filename]) => [key, path.join(folder, filename)])), dirty, revision: this.revision, artifactError: artifactError || null, result: inspectProject(project) };
  }
  forModel() {
    const state = this.snapshot();
    if (!state) fail('Create or open a project first.');
    return { project: state.project, dirty: state.dirty, revision: state.revision, validation: state.result, savedFiles: Object.values(FILES), artifactError: state.artifactError };
  }
  async create(parent, { name, description = '', sampleId = null } = {}) {
    return this.perform(async () => {
      if (this.isDirty()) fail('Save or reload the current draft before creating another project.', 409);
      const basename = safeName(name);
      if (typeof description !== 'string' || description.length > 2000) fail('The description must be no more than 2,000 characters.');
      const tasks = sampleId ? getSample(sampleId).tasks : [];
      if (!path.isAbsolute(parent)) fail('Choose an absolute parent folder.');
      const root = await realpath(parent), folder = path.join(root, basename);
      if (path.dirname(folder) !== root) fail('The project folder must stay inside the chosen parent.');
      try { await mkdir(folder); } catch (error) { if (error.code === 'EEXIST') fail('A folder with that project name already exists. Open it or choose another name.', 409); throw error; }
      const project = { id: randomUUID(), name: name.trim(), description: description.trim(), version: 'local-1', calendar: 'Monday–Friday; no holidays', tasks };
      const manifest = { schemaVersion: 1, id: project.id, name: project.name, description: project.description, calendar: project.calendar, register: FILES.register };
      const csv = registerCsv(project.tasks);
      await writeFile(path.join(folder, FILES.project), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
      await writeFile(path.join(folder, FILES.register), csv, { flag: 'wx' });
      this.active = { folder, project, dirty: false, fingerprint: await fingerprint(folder) }; this.revision++;
      await this.writeArtifacts(csv);
      return this.snapshot();
    });
  }
  async openFile(selectedFile, { discard = false } = {}) {
    return this.perform(async () => {
      if (this.isDirty() && !discard) fail('Save the current draft before opening another project.', 409);
      if (!path.isAbsolute(selectedFile) || ![FILES.project, FILES.register].includes(path.basename(selectedFile))) fail(`Choose ${FILES.project} or ${FILES.register} from an EA project folder.`);
      const folder = await realpath(path.dirname(selectedFile));
      const before = await fingerprint(folder);
      let metadata; try { metadata = JSON.parse(await readFile(path.join(folder, FILES.project), 'utf8')); } catch { fail('The project file is not readable JSON. No files were changed.'); }
      if (metadata.schemaVersion !== 1 || typeof metadata.id !== 'string' || !/^[\da-f-]{36}$/i.test(metadata.id) || typeof metadata.name !== 'string' || !metadata.name.trim() || metadata.name.length > 120 || typeof metadata.description !== 'string' || metadata.description.length > 2000 || metadata.register !== FILES.register || metadata.calendar !== 'Monday–Friday; no holidays') fail('The project file has an unsupported structure or calendar. No files were changed.');
      const tasks = parseCsv(await readFile(path.join(folder, FILES.register), 'utf8'));
      const after = await fingerprint(folder);
      if (JSON.stringify(before) !== JSON.stringify(after)) fail('The project files changed while opening them. Try again.', 409);
      this.active = { folder, project: { id: metadata.id, name: metadata.name, description: metadata.description, calendar: metadata.calendar, version: 'local-1', tasks }, fingerprint: after, dirty: false }; this.revision++;
      return this.snapshot();
    });
  }
  async reload({ discard = false } = {}) { return this.openFile(path.join(this.requireActive().folder, FILES.project), { discard }); }
  async setTask(mode, task, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const state = this.requireActive();
      if (!task || typeof task !== 'object' || Array.isArray(task)) fail('Task fields are required.');
      if (!['create', 'update'].includes(mode)) fail('Choose create or update for the task.');
      const id = mode === 'create' && !task.id ? `T-${randomUUID().slice(0, 8).toUpperCase()}` : task.id;
      if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) fail('Task IDs must use letters, numbers, periods, underscores, or hyphens (up to 64 characters).');
      const existing = state.project.tasks.findIndex(t => t.id === id);
      if (mode === 'create' && existing >= 0) fail('That Task ID already exists. Edit the existing task or use a new ID.', 409);
      if (mode === 'update' && existing < 0) fail('The task to update was not found.', 404);
      if (mode === 'create' && state.project.tasks.length >= MAX_TASKS) fail(`This version supports up to ${MAX_TASKS} tasks.`);
      const base = existing >= 0 ? state.project.tasks[existing] : { id, title: '', owner: '', type: 'task', start: '', finish: '', progress: 0, dependsOn: [] };
      const result = { ...structuredClone(base), id };
      for (const [key, limit] of [['title', 300], ['owner', 150], ['type', 20], ['start', 10], ['finish', 10]]) {
        if (task[key] == null) continue;
        if (typeof task[key] !== 'string' || task[key].length > limit) fail(`The ${key} field must be text under ${limit + 1} characters.`);
        result[key] = task[key].trim();
      }
      if (!result.title) fail('Enter a task title.');
      if (!['task', 'milestone'].includes(result.type)) fail('Type must be task or milestone.');
      for (const key of ['start', 'finish']) if (result[key] && dateValue(result[key]) === null) fail(`The ${key} date must be a real YYYY-MM-DD date.`);
      if (task.progress != null) { if (typeof task.progress !== 'number' || !Number.isFinite(task.progress) || task.progress < 0 || task.progress > 1) fail('Progress must be between 0% and 100%.'); result.progress = task.progress; }
      if (task.dependsOn != null) {
        if (!Array.isArray(task.dependsOn) || task.dependsOn.length > MAX_TASKS || task.dependsOn.some(x => typeof x !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(x))) fail('Dependencies must be Task IDs separated by semicolons.');
        result.dependsOn = [...new Set(task.dependsOn)];
      }
      if (existing >= 0) state.project.tasks[existing] = result; else state.project.tasks.push(result);
      state.dirty = true; this.revision++;
      return this.snapshot();
    });
  }
  async removeTask(id, expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const state = this.requireActive();
      if (!state.project.tasks.some(t => t.id === id)) fail('The task was not found.', 404);
      const dependents = state.project.tasks.filter(t => t.dependsOn.includes(id));
      if (dependents.length) fail(`Update the dependencies of ${dependents.map(t => t.id).join(', ')} before removing ${id}.`, 409);
      state.project.tasks = state.project.tasks.filter(t => t.id !== id); state.dirty = true; this.revision++;
      return this.snapshot();
    });
  }
  async writeArtifacts(csv) {
    const state = this.requireActive(), generatedAt = new Date().toISOString(), sourceHash = hash(csv), result = inspectProject(state.project);
    try {
      await replaceFile(path.join(state.folder, FILES.gantt), ganttDocument(state.project, result, sourceHash, generatedAt));
      await replaceFile(path.join(state.folder, FILES.validation), JSON.stringify({ generatedAt, sourceFile: FILES.register, sourceHash, ...result }, null, 2) + '\n');
      state.artifactError = null;
    } catch { state.artifactError = 'The register is saved, but the Gantt or validation file could not be refreshed. Close those files and save again.'; }
  }
  async save(expectedRevision) {
    return this.perform(async () => {
      this.checkRevision(expectedRevision); const state = this.requireActive();
      const result = inspectProject(state.project);
      if (result.errors) fail(`Resolve the ${result.errors} validation error${result.errors === 1 ? '' : 's'} before saving. The existing files have not been changed.`, 422);
      const lock = path.join(state.folder, '.ea-write.lock');
      let handle;
      try { handle = await open(lock, 'wx'); } catch (error) { if (error.code === 'EEXIST') fail('Another save may be in progress. No files were changed. If a previous run stopped, inspect and remove .ea-write.lock before retrying.', 409); throw error; }
      try {
        const current = await fingerprint(state.folder);
        if (JSON.stringify(current) !== JSON.stringify(state.fingerprint)) fail('The project or CSV was edited outside this window. Use Reload files to read it; your draft has not overwritten those changes.', 409);
        const csv = registerCsv(state.project.tasks);
        if (hash(csv) !== current.register) {
          const backups = path.join(state.folder, 'Backups');
          try { await mkdir(backups); } catch (error) { if (error.code !== 'EEXIST') throw error; }
          const info = await lstat(backups);
          if (!info.isDirectory() || info.isSymbolicLink() || path.dirname(await realpath(backups)) !== state.folder) fail('The Backups location must be a regular folder inside this project.');
          await writeFile(path.join(backups, `Task Register-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}.csv`), await readFile(path.join(state.folder, FILES.register)), { flag: 'wx' });
          const checked = await fingerprint(state.folder);
          if (JSON.stringify(checked) !== JSON.stringify(current)) fail('The files changed during save. No register changes were written. Reload files before retrying.', 409);
          await replaceFile(path.join(state.folder, FILES.register), csv);
        }
        state.fingerprint = await fingerprint(state.folder); state.dirty = false; this.revision++;
        await this.writeArtifacts(csv);
        return this.snapshot();
      } finally { await handle.close(); await unlink(lock).catch(() => {}); }
    });
  }
  async fileFor(key) {
    const state = this.requireActive();
    if (key === 'folder') return state.folder;
    if (!['register', 'gantt', 'project', 'validation'].includes(key)) fail('That project file is not available.');
    const file = path.join(state.folder, FILES[key]); await regularFile(file); return file;
  }
}
