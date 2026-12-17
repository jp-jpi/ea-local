import { itemReference } from '/hierarchy.mjs';
import { formatTimestamp } from '/date-format.mjs';

const $ = id => document.getElementById(id);
const node = (tag, text, className) => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };
export function createItemRecords({ getWorkspace, runAction }) {
  const drafts = new Map(); let itemId = null, projectFile, editingNoteId = null, working = false, externalBusy = false;
  const button = (text, callback, className = 'text-button') => { const element = node('button', text, className); element.type = 'button'; element.addEventListener('click', callback); return element; };
  const record = () => { const records = getWorkspace()?.project.itemRecords || {}; return Object.hasOwn(records, itemId) ? records[itemId] : { files: [], notes: [] }; };
  const draftKey = () => projectFile && itemId ? `${projectFile}\0${itemId}` : null;
  function rememberDraft() { const key = draftKey(); if (key) drafts.set(key, { text: $('itemNoteText').value, noteId: editingNoteId }); }
  function resetNote() { if (draftKey()) drafts.delete(draftKey()); editingNoteId = null; $('itemNoteText').value = ''; $('itemNoteSubmit').textContent = 'Add note'; $('itemNoteCancel').hidden = true; }
  function restoreDraft() {
    const draft = drafts.get(draftKey()); editingNoteId = draft?.noteId && record().notes.some(note => note.id === draft.noteId) ? draft.noteId : null;
    $('itemNoteText').value = draft?.text || ''; $('itemNoteSubmit').textContent = editingNoteId ? 'Save note' : 'Add note'; $('itemNoteCancel').hidden = !editingNoteId;
  }
  function setDisabled() {
    const workspace = getWorkspace(), locked = working || externalBusy;
    $('itemRecordsItem').disabled = locked || !workspace?.project.tasks.length;
    for (const control of $('itemRecordsBody').querySelectorAll('button,input,textarea,select')) control.disabled = locked || !itemId;
  }
  function render() {
    const workspace = getWorkspace();
    if (workspace?.files.project !== projectFile) {
      rememberDraft(); projectFile = workspace?.files.project; itemId = null; editingNoteId = null;
      $('itemNoteText').value = ''; $('itemRecordsStatus').textContent = ''; $('itemFileTypeForm').reset(); $('itemFileTypeDetails').open = false;
    }
    const items = workspace?.project.tasks || [];
    if (itemId && !items.some(item => item.id === itemId)) { rememberDraft(); itemId = null; editingNoteId = null; $('itemNoteText').value = ''; }
    const item = items.find(item => item.id === itemId);
    $('itemRecordsItem').replaceChildren(new Option('Select a milestone, task or subtask…', ''), ...items.map(item => new Option(itemReference(item), item.id)));
    $('itemRecordsItem').value = itemId || ''; $('itemRecordsBody').hidden = !item; $('itemRecordsContext').hidden = !item;
    $('itemRecordsEmpty').hidden = Boolean(item);
    $('itemRecordsEmpty').textContent = !workspace ? 'Open a saved local project to use Files & notes. Samples are read-only.' : !items.length ? 'Add a milestone in Task register, then select an item here.' : 'Select the item whose files and notes you want to view or change.';
    setDisabled();
    if (!item) { $('itemRecordsTitle').textContent = ''; $('itemRecordsHierarchy').textContent = ''; $('itemFileList').replaceChildren(); $('itemNoteList').replaceChildren(); return; }
    $('itemRecordsTitle').textContent = itemReference(item);
    const byId = new Map(items.map(item => [item.id, item])), ancestors = [], seen = new Set([item.id]); let parent = byId.get(item.parentId);
    while (parent && !seen.has(parent.id)) { seen.add(parent.id); ancestors.unshift(itemReference(parent)); parent = byId.get(parent.parentId); }
    $('itemRecordsHierarchy').textContent = [`Project: ${workspace.project.name}`, ...ancestors, itemReference(item)].join(' → ');
    $('itemLinkFiles').setAttribute('aria-label', `Link existing files to ${itemReference(item)}`);
    $('itemNoteText').setAttribute('aria-label', `Note for ${itemReference(item)}`);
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
      actions.append(button('Edit note', () => { editingNoteId = note.id; $('itemNoteText').value = note.text; $('itemNoteSubmit').textContent = 'Save note'; $('itemNoteCancel').hidden = false; rememberDraft(); $('itemNoteText').focus(); }), button('Remove note', async () => { const saved = await act('item-record', { action: 'remove-note', noteId: note.id }, 'Note removed.'); if (saved && editingNoteId === note.id) resetNote(); }));
      row.append(text, date, actions); $('itemNoteList').append(row);
    }
    setDisabled();
  }
  function selectItem(id) {
    if (working || externalBusy) return;
    rememberDraft(); itemId = getWorkspace()?.project.tasks.some(item => item.id === id) ? id : null; restoreDraft();
    $('itemRecordsStatus').textContent = ''; render();
  }
  function setWorking(value) { working = value; setDisabled(); }
  async function act(action, data, message) {
    if (working) return;
    if (!itemId || getWorkspace()?.files.project !== projectFile) { $('itemRecordsStatus').textContent = 'Select an item in the current project before making changes.'; return; }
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
  $('itemNoteText').addEventListener('input', rememberDraft);
  $('itemRecordsItem').addEventListener('change', () => selectItem($('itemRecordsItem').value));
  $('itemFileTypeForm').addEventListener('submit', async event => {
    event.preventDefault(); const result = await act('file-type', { name: $('itemFileTypeName').value, extensions: $('itemFileTypeExtensions').value }, 'Custom file type saved.');
    if (result) { $('itemFileType').value = result.workspace.project.fileTypes.at(-1).id; $('itemFileTypeForm').reset(); $('itemFileTypeDetails').open = false; }
  });
  return { refresh: render, setBusy(value) { externalBusy = value; setDisabled(); }, open(id) { render(); selectItem(id); if (itemId) $('itemRecordsTitle').focus(); } };
}
