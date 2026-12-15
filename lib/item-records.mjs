import path from 'node:path';
import { AppError } from './openai.mjs';

export const DEFAULT_FILE_TYPES = [
  { id: 'documents', name: 'Common documents', extensions: ['doc', 'docx', 'xls', 'xlsx', 'xlsm', 'pdf', 'txt', 'md'] },
  { id: 'word', name: 'Word documents', extensions: ['doc', 'docx', 'docm', 'rtf', 'odt'] },
  { id: 'excel', name: 'Excel spreadsheets', extensions: ['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods'] },
  { id: 'pdf', name: 'PDF documents', extensions: ['pdf'] },
  { id: 'text', name: 'Text and data', extensions: ['txt', 'md', 'json', 'csv', 'log'] },
  { id: 'images', name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'svg'] }
];
const invalid = message => { throw new AppError(message, 422, 'item_records_error'); };
const uuid = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const timestamp = value => typeof value === 'string' && value.length < 40 && Number.isFinite(Date.parse(value));
export function fileTypes(project) { return [...DEFAULT_FILE_TYPES, ...(project.fileTypes || []), { id: 'all', name: 'All files', extensions: ['*'] }]; }
export function customFileType(name, extensions, id) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) invalid('Enter a file type name of up to 80 characters.');
  if (typeof extensions === 'string') extensions = extensions.split(/[\s,;]+/).filter(Boolean).map(value => value.replace(/^\./, '').toLowerCase());
  if (!Array.isArray(extensions) || !extensions.length || extensions.length > 15 || extensions.some(value => typeof value !== 'string' || !/^[a-z0-9]{1,16}$/.test(value))) invalid('Enter extensions such as .cas or .dat, separated by commas.');
  return { id, name: name.trim(), extensions: [...new Set(extensions)] };
}
export function readItemRecords(metadata) {
  const records = metadata.itemRecords ?? {}, types = metadata.fileTypes ?? [];
  if (!records || typeof records !== 'object' || Array.isArray(records) || Object.keys(records).length > 500 || !Array.isArray(types) || types.length > 30) invalid('The saved notes or file types have an unsupported structure. No files were changed.');
  const clean = Object.create(null), seen = new Set();
  for (const [id, record] of Object.entries(records)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id) || !record || !Array.isArray(record.notes) || !Array.isArray(record.files) || record.notes.length > 100 || record.files.length > 100) invalid('The saved item records are invalid. No files were changed.');
    const notes = record.notes.map(note => {
      if (!note || !uuid(note.id) || seen.has(note.id) || typeof note.text !== 'string' || !note.text.trim() || note.text.length > 10000 || !timestamp(note.createdAt) || !timestamp(note.updatedAt)) invalid('A saved note is invalid. No files were changed.');
      seen.add(note.id); return { id: note.id, text: note.text, createdAt: note.createdAt, updatedAt: note.updatedAt };
    });
    const files = record.files.map(file => {
      if (!file || !uuid(file.id) || seen.has(file.id) || typeof file.name !== 'string' || !file.name.trim() || file.name.length > 300 || typeof file.path !== 'string' || !file.path || file.path.length > 32000 || /[\x00-\x1f]/.test(file.path) || !timestamp(file.addedAt)) invalid('A saved file link is invalid. No files were changed.');
      seen.add(file.id); return { id: file.id, name: file.name, path: file.path, addedAt: file.addedAt };
    });
    clean[id] = { notes, files };
  }
  const typeIds = new Set(DEFAULT_FILE_TYPES.map(type => type.id)); typeIds.add('all');
  const fileTypeList = types.map(type => {
    if (!type || !uuid(type.id) || typeIds.has(type.id)) invalid('A saved custom file type is invalid.');
    typeIds.add(type.id); return customFileType(type.name, type.extensions, type.id);
  });
  return { itemRecords: clean, fileTypes: fileTypeList };
}
export function linkedFilePath(folder, storedPath) {
  if (path.isAbsolute(storedPath)) return path.normalize(storedPath);
  const resolved = path.resolve(folder, storedPath), relative = path.relative(folder, resolved);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) invalid('This relative file link leaves the project folder. Link the file again.');
  return resolved;
}
export function modelProject(project) {
  const shown = structuredClone(project);
  for (const record of Object.values(shown.itemRecords || {})) record.files = record.files.map(({ path: location, ...file }) => ({ ...file, extension: path.extname(file.name) }));
  return shown;
}
export const canOpenLinkedFile = file => !/\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|lnk|url|hta|reg|cpl)$/i.test(file);
