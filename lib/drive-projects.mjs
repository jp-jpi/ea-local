import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, realpath, lstat, readdir } from 'node:fs/promises';
import { AppError } from './openai.mjs';

const key = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const projectId = file => `d-${createHash('sha256').update(key(file)).digest('hex').slice(0, 32)}`;
const fileLimit = 2 * 1024 * 1024;
export class DriveProjects {
  constructor(file) { if (!path.isAbsolute(file)) throw Error('Drive settings need an absolute path.'); this.file = file; this.root = null; this.warning = null; this.queue = Promise.resolve(); }
  async load() {
    try {
      const info = await lstat(this.file); if (!info.isFile() || info.isSymbolicLink() || info.size > 65536) throw Error('Invalid settings');
      const saved = JSON.parse(await readFile(this.file, 'utf8'));
      if (saved.schemaVersion !== 1 || typeof saved.root !== 'string' || !path.isAbsolute(saved.root)) throw Error('Invalid settings');
      this.root = saved.root;
    } catch (error) { if (error.code !== 'ENOENT') this.warning = 'The Google Drive folder setting is unreadable. Its file was preserved; choose the folder again to replace the setting.'; }
    return this;
  }
  contains(folder) {
    if (!this.root || !folder) return false;
    const relative = path.relative(key(this.root), key(folder));
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
  }
  async requireRoot() {
    if (!this.root) throw new AppError('Choose the Google Drive projects folder first.', 400);
    try { const root = await realpath(this.root); if (!(await lstat(root)).isDirectory()) throw Error('Not a folder'); return root; }
    catch { throw new AppError('The Google Drive projects folder is unavailable. Start Drive for desktop and check its connection, or choose the synced folder again.', 409); }
  }
  configure(folder) {
    const action = this.queue.catch(() => {}).then(async () => {
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new AppError('Select a synced Google Drive folder.', 400);
      let root; try { root = await realpath(folder); if (!(await lstat(root)).isDirectory()) throw Error('Not a folder'); } catch { throw new AppError('The selected folder is unavailable.', 400); }
      await mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${randomUUID()}.tmp`;
      try {
        if (this.warning) { const old = await readFile(this.file); await writeFile(`${this.file}.previous-${randomUUID()}.json`, old, { flag: 'wx', mode: 0o600 }); }
        await writeFile(temp, JSON.stringify({ schemaVersion: 1, root }, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); await rename(temp, this.file);
      } finally { await unlink(temp).catch(() => {}); }
      this.root = root; this.warning = null;
      return root;
    }); this.queue = action; return action;
  }
  async list() {
    await this.queue.catch(() => {});
    const status = { configured: Boolean(this.root), root: this.root, available: false, message: this.warning || 'Choose a folder inside Google Drive for desktop for your Executive Assistant projects.', sync: 'Google Drive for desktop manages cloud transfer. Check its sync status before opening a project on another computer.' };
    if (!this.root) return { projects: [], status };
    let root, children;
    try { root = await this.requireRoot(); children = await readdir(root, { withFileTypes: true }); }
    catch { status.message = 'The selected Drive folder is unavailable. Start Drive for desktop and check its connection.'; return { projects: [], status }; }
    status.available = true; status.message = 'Project changes save to this folder automatically. Cloud transfer is handled by Google Drive for desktop.';
    const folders = children.filter(child => child.isDirectory() && !child.isSymbolicLink() && !child.name.startsWith('.ea-copy-')).sort((a, b) => a.name.localeCompare(b.name));
    if (folders.length > 250) status.message += ' Only the first 250 folders are checked; choose a dedicated projects folder for a shorter list.';
    const projects = [];
    for (const entry of folders.slice(0, 250)) {
      const folder = path.join(root, entry.name), file = path.join(folder, 'Project.ea.json');
      try {
        for (const name of ['Project.ea.json', 'Task Register.csv']) { const info = await lstat(path.join(folder, name)); if (!info.isFile() || info.isSymbolicLink() || info.size > fileLimit) throw Error('Not a project file'); }
        const metadata = JSON.parse(await readFile(file, 'utf8'));
        if (![1, 2, 3, 4, 5].includes(metadata.schemaVersion) || metadata.register !== 'Task Register.csv' || typeof metadata.name !== 'string' || !metadata.name.trim() || metadata.name.length > 120 || typeof metadata.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(metadata.id)) continue;
        projects.push({ id: projectId(file), projectId: metadata.id, name: metadata.name, projectFile: file, folder, available: true, lastOpenedAt: null, current: false, storage: 'google-drive' });
      } catch { /* Ignore unrelated or incomplete folders; opening a listed project performs full validation. */ }
    }
    return { projects, status };
  }
  async fileFor(id) {
    const project = (await this.list()).projects.find(project => project.id === id);
    if (!project) throw new AppError('This Drive project is unavailable. Refresh the project list and check Drive for desktop.', 404);
    return project.projectFile;
  }
}
