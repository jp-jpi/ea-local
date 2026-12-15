import { itemReference } from '/hierarchy.mjs';
import { formatTimestamp } from '/date-format.mjs';

const $ = id => document.getElementById(id);
const node = (tag, text, className) => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };
export function createItemRecords({ getWorkspace, runAction }) {
  const dialog = $('itemRecordsDialog'); let itemId, projectFile, editingNoteId = null, working = false;
  const button = (text, callback, className = 'text-button') => { const element = node('button', text, className); element.type = 'button'; element.addEventListener('click', callback); return element; };
  const record = () => { const records = getWorkspace()?.project.itemRecords || {}; return Object.hasOwn(records, itemId) ? records[itemId] : { files: [], notes: [] }; };
  function resetNote() { editingNoteId = null; $('itemNoteText').value = ''; $('itemNoteSubmit').textContent = 'Add note'; $('itemNoteCancel').hidden = true; }
  function render() {
    const workspace = getWorkspace(), item = workspace?.project.tasks.find(item => item.id === itemId);
    if (!item || workspace.files.project !== projectFile) { dialog.close(); return; }
    $('itemRecordsTitle').textContent = itemReference(item);
    const previousType = $('itemFileType').value;
    $('itemFileType').replaceChildren(...workspace.fileTypes.map(type => new Option(type.name, type.id)));
    if (workspace.fileTypes.some(type => type.id === previousType)) $('itemFileType').value = previousType;
    const data = record(); $('itemFileList').replaceChildren(); $('itemNoteList').replaceChildren();
    $('itemFilesEmpty').hidden = data.files.length > 0; $('itemNotesEmpty').hidden = data.notes.length > 0;
    for (const file of data.files) {
      const row = node('li', '', 'item-file'), copy = node('div', '', 'item-record-copy'), name = node('strong', file.name), location = node('small', file.path);
      copy.append(name, location); row.append(copy);
      const actions = node('div', '', 'item-record-actions');
      for (const [label, action] of [['Open', 'open'], ['Show in folder', 'reveal']]) actions.append(button(label, () => act('linked-file', { fileId: file.id, action }, `Opened ${file.name}.`)));
      const unlink = button('Unlink', () => act('item-record', { action: 'unlink-file', fileId: file.id }, 'File link removed.'), 'text-button'); unlink.title = 'Remove this link; keep the original file'; actions.append(unlink); row.append(actions); $('itemFileList').append(row);
    }
    for (const note of [...data.notes].reverse()) {
      const row = node('li', '', 'item-note'), text = node('p', note.text), date = node('small', `Added ${formatTimestamp(note.createdAt)}${note.updatedAt !== note.createdAt ? ` · Edited ${formatTimestamp(note.updatedAt)}` : ''}`);
      const actions = node('div', '', 'item-record-actions');
      actions.append(button('Edit note', () => { editingNoteId = note.id; $('itemNoteText').value = note.text; $('itemNoteSubmit').textContent = 'Save note'; $('itemNoteCancel').hidden = false; $('itemNoteText').focus(); }), button('Remove note', async () => { const saved = await act('item-record', { action: 'remove-note', noteId: note.id }, 'Note removed.'); if (saved && editingNoteId === note.id) resetNote(); }));
      row.append(text, date, actions); $('itemNoteList').append(row);
    }
  }
  function setWorking(value) { working = value; for (const control of dialog.querySelectorAll('button,input,textarea,select')) control.disabled = value; }
  async function act(action, data, message) {
    if (working) return;
    if (getWorkspace()?.files.project !== projectFile) { $('itemRecordsStatus').textContent = 'The project changed. Close this panel and open the item again.'; return; }
    $('itemRecordsStatus').textContent = ''; setWorking(true);
    try {
      const result = await runAction(action, { itemId, ...data }, { message });
      if (!result || result.canceled) return;
      if (result.workspace?.artifactError) { $('itemRecordsStatus').textContent = result.workspace.artifactError; return; }
      render(); $('itemRecordsStatus').textContent = action === 'linked-file' ? message : 'Saved automatically.'; return result;
    } catch (error) { $('itemRecordsStatus').textContent = error.message; }
    finally { setWorking(false); }
  }
  $('itemLinkFiles').addEventListener('click', () => act('link-files', { typeId: $('itemFileType').value }, 'File links saved automatically.'));
  $('itemNoteForm').addEventListener('submit', async event => {
    event.preventDefault(); const saved = await act('item-record', { action: editingNoteId ? 'edit-note' : 'add-note', noteId: editingNoteId, text: $('itemNoteText').value }, 'Note saved automatically.');
    if (saved) { resetNote(); $('itemNoteText').focus(); }
  });
  $('itemNoteCancel').addEventListener('click', resetNote);
  $('itemFileTypeForm').addEventListener('submit', async event => {
    event.preventDefault(); const result = await act('file-type', { name: $('itemFileTypeName').value, extensions: $('itemFileTypeExtensions').value }, 'Custom file type saved.');
    if (result) { $('itemFileType').value = result.workspace.project.fileTypes.at(-1).id; $('itemFileTypeForm').reset(); $('itemFileTypeDetails').open = false; }
  });
  $('itemRecordsClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (working) event.preventDefault(); });
  return { open(id) { const workspace = getWorkspace(); if (!workspace) return; itemId = id; projectFile = workspace.files.project; resetNote(); $('itemRecordsStatus').textContent = ''; $('itemFileTypeDetails').open = false; render(); dialog.showModal(); $('itemLinkFiles').focus(); } };
}
