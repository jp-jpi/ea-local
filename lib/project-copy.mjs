import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { mkdir, readdir, lstat, realpath, copyFile, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { AppError } from './openai.mjs';
import { linkedFilePath } from './item-records.mjs';

const failure = message => { throw new AppError(message, 409, 'project_copy_error'); };
const inside = (root, file) => { const relative = path.relative(root, file); return relative === '' || !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`); };
const digest = async file => { const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex'); };
async function verifiedCopy(source, destination) {
  const before = await lstat(source); if (!before.isFile() || before.isSymbolicLink()) failure('A project or linked file is not a regular file. File-system links cannot be copied.');
  await copyFile(source, destination, constants.COPYFILE_EXCL);
  const after = await lstat(source);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || await digest(source) !== await digest(destination)) failure('A file changed while the project was being copied. Close its editor and try again.');
  return { size: after.size, mtimeMs: after.mtimeMs };
}
export async function copyProjectFolder({ source, parent, name, metadata, includeLinkedFiles = true, verifySource }) {
  source = await realpath(source); parent = await realpath(parent);
  if (inside(source, parent)) failure('Choose a Drive projects folder outside the current project folder.');
  const target = path.join(parent, name);
  if (path.dirname(target) !== parent) failure('The destination must stay inside the selected projects folder.');
  try { await lstat(target); failure('A folder with that name already exists in Google Drive. Choose another project folder name.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const nonce = randomUUID(), stage = path.join(parent, `.ea-copy-${nonce}`), marker = path.join(stage, '.ea-copy-owner');
  await mkdir(stage); await writeFile(marker, nonce, { flag: 'wx' });
  let published = false, markerRemoved = false, count = 0;
  try {
    const initialFiles = new Map();
    async function copyDirectory(from, to, depth = 0) {
      if (depth > 30) failure('The project folder is nested too deeply to copy.');
      for (const entry of await readdir(from, { withFileTypes: true })) {
        if (++count > 10000) failure('The project exceeds the 10,000-entry copy limit.');
        if (entry.name === '.ea-write.lock' || entry.name === '.ea-copy-owner' || /^\.ea-.*\.tmp$/.test(entry.name)) continue;
        const input = path.join(from, entry.name), output = path.join(to, entry.name);
        if (entry.isSymbolicLink()) failure('The project contains a file-system link. Replace it with a regular file before copying.');
        if (entry.isDirectory()) { await mkdir(output); await copyDirectory(input, output, depth + 1); }
        else if (entry.isFile()) { const stamp = await verifiedCopy(input, output); initialFiles.set(path.relative(source, input), stamp); }
        else failure('The project contains an unsupported file-system entry.');
      }
    }
    await copyDirectory(source, stage);
    const copiedMetadata = structuredClone(metadata), external = new Map();
    for (const record of Object.values(copiedMetadata.itemRecords || {})) for (const file of record.files) {
      const resolved = linkedFilePath(source, file.path);
      if (inside(source, resolved)) { const relative = path.relative(source, resolved); if (!initialFiles.has(relative)) failure(`The linked project file “${file.name}” is missing. Repair the link before copying.`); file.path = relative; continue; }
      if (!includeLinkedFiles) continue;
      const sourceKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (!external.has(sourceKey)) {
        const linkedFolder = path.join(stage, 'Linked files');
        try { await mkdir(linkedFolder); } catch (error) { if (error.code !== 'EEXIST' || !(await lstat(linkedFolder)).isDirectory()) throw error; }
        const base = path.parse(file.name), stem = base.name.slice(0, 170) || 'Linked file', ext = base.ext.slice(0, 25); let suffix = 0, destination;
        while (true) {
          destination = path.join(linkedFolder, `${stem}${suffix ? ` (${suffix + 1})` : ''}${ext}`);
          try { await lstat(destination); suffix++; } catch (error) { if (error.code === 'ENOENT') break; throw error; }
        }
        try { await verifiedCopy(resolved, destination); }
        catch (error) { if (error instanceof AppError) throw error; failure(`The linked file “${file.name}” is unavailable. Repair its link or clear Include files linked from outside the project folder.`); }
        external.set(sourceKey, path.relative(stage, destination));
      }
      file.path = external.get(sourceKey);
    }
    // Rewritten links are saved only in the new copy; all original bytes remain untouched.
    await writeFile(path.join(stage, 'Project.ea.json'), JSON.stringify(copiedMetadata, null, 2) + '\n');
    await verifySource();
    const currentFiles = new Set();
    async function checkDirectory(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.name === '.ea-write.lock' || entry.name === '.ea-copy-owner' || /^\.ea-.*\.tmp$/.test(entry.name)) continue; if (entry.isSymbolicLink()) failure('A file-system link appeared while copying. Try again after the changes finish.'); if (entry.isDirectory()) await checkDirectory(file); else { const relative = path.relative(source, file), stamp = initialFiles.get(relative), actual = await lstat(file); if (!stamp || stamp.size !== actual.size || stamp.mtimeMs !== actual.mtimeMs) failure('Project files changed while copying. Close their editors and try again.'); currentFiles.add(relative); } } }
    await checkDirectory(source); if (currentFiles.size !== initialFiles.size || [...currentFiles].some(file => !initialFiles.has(file))) failure('Project files were added or removed during copying. Try again after those changes finish.');
    try { await lstat(target); failure('The destination folder was created by another process. No existing folder was overwritten.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await rm(marker); markerRemoved = true; await rename(stage, target); published = true;
    return { projectFile: path.join(target, 'Project.ea.json'), folder: target, copiedExternalFiles: external.size };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('The project copy could not be completed. Check Drive availability, free space and any open files. The original project is unchanged.', 409, 'project_copy_error');
  } finally {
    if (!published) {
      try {
        // Delete only this operation's unique staging directory within the resolved parent.
        if (path.dirname(stage) === parent && path.basename(stage) === `.ea-copy-${nonce}` && !(await lstat(stage)).isSymbolicLink() && await realpath(path.dirname(stage)) === parent) {
          const owner = await readFile(marker, 'utf8').catch(() => null);
          if (owner === nonce || markerRemoved && owner === null) await rm(stage, { recursive: true, force: true });
        }
      } catch { /* An unavailable Drive may leave a hidden .ea-copy folder for later cleanup. */ }
    }
  }
}
