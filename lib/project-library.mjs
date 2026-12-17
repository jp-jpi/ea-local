import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, mkdir, lstat, unlink } from 'node:fs/promises';
import { AppError } from './openai.mjs';
import { FILES } from './workspace.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
const uuid = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const key = value => process.platform === 'win32' ? path.normalize(value).toLowerCase() : path.normalize(value);
const empty = () => ({ schemaVersion: 1, lastProjectId: null, projects: [] });

export class ProjectLibrary {
  constructor(file, { driveProjects = null } = {}) {
    if (!path.isAbsolute(file)) throw new Error('The project library needs an absolute storage path.');
    this.file = file; this.driveProjects = driveProjects; this.state = empty(); this.queue = Promise.resolve(); this.warning = null; this.restoreError = null; this.readOnly = false;
  }
  async load() {
    try {
      const info = await lstat(this.file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) throw Error('Invalid library file');
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      if (data.schemaVersion !== 1 || !Array.isArray(data.projects) || !(data.lastProjectId === null || uuid(data.lastProjectId))) throw Error('Invalid library structure');
      const ids = new Set(), paths = new Set();
      const projects = data.projects.map(entry => {
        if (!entry || !uuid(entry.id) || !uuid(entry.projectId) || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 120 || typeof entry.projectFile !== 'string' || !path.isAbsolute(entry.projectFile) || path.basename(entry.projectFile) !== FILES.project || typeof entry.lastOpenedAt !== 'string' || !Number.isFinite(Date.parse(entry.lastOpenedAt)) || ids.has(entry.id) || paths.has(key(entry.projectFile))) throw Error('Invalid project entry');
        ids.add(entry.id); paths.add(key(entry.projectFile));
        return { id: entry.id, projectId: entry.projectId, name: entry.name, projectFile: entry.projectFile, lastOpenedAt: entry.lastOpenedAt };
      });
      if (data.lastProjectId && !ids.has(data.lastProjectId)) throw Error('Missing last project');
      this.state = { schemaVersion: 1, lastProjectId: data.lastProjectId, projects };
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.readOnly = true;
        this.warning = 'The saved project list is unreadable. Its file has been preserved. You can still add or open projects for this session, but the list cannot be saved until the file is repaired.';
      }
    }
    return this;
  }
  resolve(id) {
    const entry = this.state.projects.find(project => project.id === id);
    if (!entry) throw new AppError('Choose a project from the saved project list.', 404, 'project_not_found');
    return { ...entry };
  }
  remember(snapshot) {
    const action = this.queue.catch(() => {}).then(async () => {
      const projectFile = snapshot.files.project, previous = this.state.projects.find(entry => key(entry.projectFile) === key(projectFile));
      const entry = { id: previous?.id || randomUUID(), projectId: snapshot.project.id, name: snapshot.project.name, projectFile, lastOpenedAt: new Date().toISOString() };
      this.state = { schemaVersion: 1, lastProjectId: entry.id, projects: [entry, ...this.state.projects.filter(item => item.id !== entry.id)] };
      this.restoreError = null;
      if (this.readOnly) return entry.id;
      let temp;
      try {
        const text = JSON.stringify(this.state, null, 2) + '\n'; if (Buffer.byteLength(text) > MAX_BYTES) throw Error('Project list too large');
        await mkdir(path.dirname(this.file), { recursive: true });
        try { const info = await lstat(this.file); if (!info.isFile() || info.isSymbolicLink()) throw Error('Invalid library target'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        temp = path.join(path.dirname(this.file), `.project-library-${randomUUID()}.tmp`);
        await writeFile(temp, text, { flag: 'wx', mode: 0o600 }); await rename(temp, this.file); temp = null; this.warning = null;
      } catch {
        this.warning = 'The project is open, but its place in the project list could not be saved. The project files remain available; check access to the application data folder.';
      } finally { if (temp) await unlink(temp).catch(() => {}); }
      return entry.id;
    });
    this.queue = action; return action;
  }
  async open(workspace, id) {
    const entry = typeof id === 'string' && id.startsWith('d-') && this.driveProjects ? { projectFile: await this.driveProjects.fileFor(id) } : this.resolve(id);
    let state;
    try { state = await workspace.openFile(entry.projectFile, { discard: true }); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('This project’s files are unavailable. Use Add existing project if they have moved, or choose another saved project.', 404, 'project_unavailable');
    }
    await this.remember(state); return state;
  }
  async restore(workspace) {
    if (workspace.snapshot()) { await this.remember(workspace.snapshot()); return; }
    if (!this.state.lastProjectId) return;
    const entry = this.resolve(this.state.lastProjectId);
    try { await this.open(workspace, entry.id); }
    catch { this.restoreError = `The last project, “${entry.name}”, could not be reopened. Its files may have moved or become unavailable. Choose another project below, or use Add existing project to locate it.`; }
  }
  async list(activeFile = null) {
    await this.queue.catch(() => {});
    const projects = await Promise.all(this.state.projects.map(async entry => {
      const folder = path.dirname(entry.projectFile);
      let available = true;
      try {
        for (const file of [entry.projectFile, path.join(folder, FILES.register)]) { const info = await lstat(file); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) available = false; }
      } catch { available = false; }
      return { ...entry, folder, available, storage: this.driveProjects?.contains(folder) ? 'google-drive' : 'local', current: Boolean(activeFile && key(activeFile) === key(entry.projectFile)) };
    }));
    const drive = this.driveProjects ? await this.driveProjects.list() : null;
    for (const entry of drive?.projects || []) if (!projects.some(project => key(project.projectFile) === key(entry.projectFile))) projects.push({ ...entry, current: Boolean(activeFile && key(activeFile) === key(entry.projectFile)) });
    return { projects, warning: this.warning, restoreError: this.restoreError, ...(drive ? { drive: drive.status } : {}) };
  }
  async forModel(activeFile = null) {
    const list = await this.list(activeFile);
    return { projects: list.projects.map(({ id, name, lastOpenedAt, available, current, storage }) => ({ id, name, lastOpenedAt, available, current, storage })), warning: this.warning };
  }
}
