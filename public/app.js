import { defaultAssignment } from '/teams.mjs';
import { createTeams, rosterEditor, assignmentPicker } from '/team-ui.js';
import { ganttSvg } from '/gantt.mjs';
import { hierarchyProject, dependencyChoices, scopeChoices, descendantIds, milestoneFor, dateValue, itemReference } from '/hierarchy.mjs';
import { formatDate, formatTimestamp } from '/date-format.mjs';
import { taskChangeErrors } from '/project.mjs';
import { EDITOR_FIELDS, findingTarget } from '/finding-navigation.mjs';
import { createItemBuilder } from '/item-builder.js';
import { enhanceDateInput, readDateInput, setDateInputValue, setDateMaximum, setDateDisabled } from '/date-input.js';
import { createItemRecords } from '/item-records.js';
import { createDriveProjects, usesDriveFolder } from '/drive-projects.js';
const $ = id => document.getElementById(id);
let session, workspace, selectedProject, busy = false, controller, currentTab = 'timeline', hasModels = false, editingTask = null, editorRevision;
let selectedDependencies = new Set();
let newTeamEditor, taskAssignment;
let selectedSource = 'baseline', saving = false;
let savedProjects = { projects: [], warning: null, restoreError: null };
let quickLevel = null, quickParent = null;
const fieldIds = EDITOR_FIELDS;
const projectTabs = ['timeline', 'register', 'records'];
const itemRecords = createItemRecords({ getWorkspace: () => selectedSource === 'workspace' ? workspace : null, runAction: workspaceAction });
const driveProjects = createDriveProjects({ getWorkspace: () => selectedSource === 'workspace' ? workspace : null, getProjects: () => savedProjects, getBusy: () => busy, runAction: workspaceAction, refreshList: refreshProjectLibrary, openNewProject });
const teamsUI = createTeams({ getWorkspace: () => isWorkspace() ? workspace : null, getBusy: () => busy, runAction: workspaceAction });
function applyAIVisibility(visible) {
  if (typeof visible !== 'boolean') return;
  const active = document.activeElement;
  const moveFocus = !visible && active?.closest('[data-ai-feature]');
  if (!visible && $('planDialog').open) $('planDialog').close();
  document.body.classList.toggle('ai-hidden', !visible);
  if (moveFocus) $('projectMenu').focus();
}
if (window.eaDesktop) {
  window.eaDesktop.onAIVisibilityChange(applyAIVisibility);
  window.eaDesktop.getAIVisibility().then(applyAIVisibility).catch(() => {});
}
for (const id of [...new Set(Object.values(fieldIds))]) {
  if (id === 'taskAssignment') continue;
  const error = document.createElement('span'); error.id = `${id}Error`; error.className = 'field-error'; error.setAttribute('aria-live', 'polite');
  $(id).after(error); $(id).setAttribute('aria-describedby', error.id);
}
const isWorkspace = () => selectedSource === 'workspace' && Boolean(workspace);
for (const id of ['taskReportingDate', 'taskStart', 'taskFinish']) enhanceDateInput($(id));
function notice(message, kind = 'error') { $('noticeText').textContent = message; $('notice').classList.toggle('success', kind === 'success'); $('notice').classList.remove('hidden'); }
async function api(url, options = {}) {
  const headers = { ...(options.method ? { 'content-type': 'application/json', 'x-ea-csrf': session?.csrf } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || 'The request could not be completed.'), { fields: body.fields, code: body.code });
  return body;
}
const post = (url, data = {}) => api(url, { method: 'POST', body: JSON.stringify(data) });
function updateControls() {
  for (const button of document.querySelectorAll('[data-file-action]')) button.disabled = busy || !session?.fileToolsAvailable;
  for (const button of document.querySelectorAll('[data-workspace-action]')) button.disabled = busy || !isWorkspace();
  for (const button of document.querySelectorAll('[data-finding-action]')) button.disabled = busy;
  $('registerHint').textContent = isWorkspace() ? 'Edit progress here. Parent progress calculates from child items. Changes save automatically.' : 'Sample hierarchy · read-only';
  const drive = isWorkspace() && usesDriveFolder(workspace, savedProjects.drive);
  $('saveState').textContent = saving ? 'Saving…' : isWorkspace() ? `${drive ? 'Saved to Drive folder' : 'Saved automatically'}${workspace.savedAt ? ` · ${new Date(workspace.savedAt).toLocaleTimeString()}` : ''}` : 'Read-only sample';
  if (isWorkspace()) $('projectKind').textContent = drive ? 'Google Drive folder' : 'Local files';
  for (const button of document.querySelectorAll('[data-project-id]')) button.disabled = busy || button.dataset.available !== 'true';
  $('retryFileUpdates').classList.toggle('hidden', !workspace?.artifactError);
  driveProjects.refresh();
}
function setBusy(value) {
  busy = value; document.body.classList.toggle('busy', value);
  itemRecords.setBusy(value);
  $('send').disabled = value || !session?.connected || !hasModels;
  $('stop').classList.toggle('hidden', !controller); $('send').classList.toggle('hidden', Boolean(controller));
  for (const id of ['projectMenu', 'model', 'newChat', 'signIn', 'signOut', 'refreshModels', 'preview', 'accountChoice', 'createProject', 'applyTask', 'removeTask', 'cancelTask', 'cancelProject', 'teamsCancel', 'teamsSave']) $(id).disabled = value;
  for (const button of document.querySelectorAll('[data-source]')) button.disabled = value;
  updateControls();
}
function resetMessages() { document.querySelectorAll('.message').forEach(m => m.remove()); $('welcome').classList.remove('hidden'); }
function applyProjectLibrary(value) {
  savedProjects = value || { projects: [] };
  $('projectListStatus').textContent = savedProjects.warning || savedProjects.restoreError || (savedProjects.projects.length ? 'Choose a project. The last opened project returns automatically next time.' : 'No saved projects yet. Create a project or add an existing one once.');
  $('projectList').replaceChildren();
  for (const entry of savedProjects.projects) {
    const row = document.createElement('li'), button = document.createElement('button'), name = document.createElement('strong'), location = document.createElement('small'), status = document.createElement('span');
    button.type = 'button'; button.className = 'saved-project'; button.dataset.projectId = entry.id; button.dataset.available = String(entry.available);
    name.textContent = entry.name; location.textContent = entry.folder; location.title = entry.folder;
    status.textContent = `${entry.storage === 'google-drive' ? 'Google Drive folder · ' : ''}${!entry.available ? 'Unavailable — check the folder or Drive for desktop' : entry.current ? 'Current project' : entry.lastOpenedAt ? `Last opened ${formatTimestamp(entry.lastOpenedAt)}` : 'Available in your selected Drive folder'}`;
    button.setAttribute('aria-label', `Open ${entry.name}${entry.current ? ', current project' : ''}${entry.available ? '' : ', unavailable'}`);
    button.classList.toggle('current-project', entry.current); button.append(name, location, status); row.append(button); $('projectList').append(row);
    button.addEventListener('click', async () => {
      try {
        const result = await workspaceAction('open', { projectId: entry.id }, { clearChat: true, message: 'Project opened. Changes save automatically.' });
        if (result?.workspace) $('projectsDialog').close();
      } catch (error) {
        $('projectListStatus').textContent = error.message;
        notice(error.message);
      }
    });
  }
  updateControls();
}
async function refreshProjectLibrary() {
  const result = await api('/api/projects'); applyProjectLibrary(result.projects);
}
function addMessage(role, text, state = '') {
  $('welcome').classList.add('hidden');
  const article = document.createElement('article'); article.className = `message ${role}`;
  const label = document.createElement('div'); label.className = 'message-label'; label.textContent = role === 'user' ? 'You' : 'EA Local';
  const body = document.createElement('div'); body.className = 'message-body'; body.textContent = text;
  const status = document.createElement('div'); status.className = 'message-state'; status.textContent = state;
  article.append(label, body, status); $('messages').append(article); $('messages').scrollTop = $('messages').scrollHeight;
  return { article, body, status };
}
function applyWorkspace(state, select = true) {
  workspace = state;
  if (state) {
    $('folderPath').textContent = state.files.register; $('folderPath').title = state.files.register;
    $('artifactError').textContent = state.artifactError || ''; $('artifactError').classList.toggle('hidden', !state.artifactError);
    $('migrationNote').textContent = state.migrationNote || ''; $('migrationNote').classList.toggle('hidden', !state.migrationNote);
    if (select) { selectedSource = 'workspace'; selectedProject = state.project; renderProject(state.result, 'project_files'); }
  }
  updateControls();
}
function renderProject(result, source = 'local_preview') {
  $('registerFindingContext').classList.add('hidden');
  $('fileDetails').classList.toggle('hidden', !isWorkspace()); $('fileIntro').classList.toggle('hidden', isWorkspace());
  $('projectName').textContent = selectedProject?.name || result.name;
  $('projectDescription').textContent = selectedProject?.description || (isWorkspace() ? 'Your project files, in a folder you control.' : 'Synthetic project for trying the tools.');
  $('projectKind').textContent = isWorkspace() ? 'Local files' : 'Read-only sample';
  $('taskCount').textContent = result.taskCount;
  $('completion').textContent = result.completion === null ? '—' : `${Math.round(result.completion * 100)}%`;
  $('validationStatus').textContent = result.status === 'PASS' ? 'Passed' : result.status === 'FAIL' ? 'Issues found' : 'Review';
  $('validationStatus').className = result.status === 'PASS' ? 'pass' : 'fail';
  $('sourceBadge').textContent = source === 'ai_tool' ? 'AI tool call · local result' : isWorkspace() ? 'Saved project · no AI usage' : 'Sample preview · no AI usage';
  $('findingCount').textContent = `${result.errors} errors · ${result.warnings} warnings`; $('progressBasis').textContent = result.completionBasis;
  // The shared renderer XML-escapes project strings and emits no scripts.
  $('chart').innerHTML = ganttSvg(result.chart, result.name);
  if (!$('chart').firstChild) $('chart').textContent = result.chart ? 'The timeline exceeds the ten-year display limit. The task register remains available.' : 'Add dated tasks to build the Gantt view.';
  $('taskRows').replaceChildren();
  for (const task of selectedProject?.tasks ?? result.chart?.tasks ?? []) {
    const tr = document.createElement('tr'), title = document.createElement('td'), number = document.createElement('small'); number.textContent = `${task.number} · ${task.type}`;
    tr.dataset.taskId = String(task.id ?? ''); tr.tabIndex = -1; title.dataset.fields = 'title type parentId id';
    title.style.paddingLeft = `${15 + (task.depth || 0) * 18}px`; title.append(number, document.createTextNode(task.title)); tr.append(title);
    tr.classList.add(`item-${task.type}`); tr.classList.toggle('summary-row', Boolean(task.isSummary));
    const byId = new Map((selectedProject?.tasks ?? []).map(t => [t.id, t]));
    const dependencies = task.dependsOn.map(id => { const item = byId.get(id); return item ? `${item.number} ${item.title}` : 'Missing predecessor'; }).join('; ');
    const cells = [task.owner || 'Unassigned', task.type === 'milestone' ? '—' : task.start ? formatDate(task.start) : task.isSummary ? 'From children' : 'Unknown', task.type === 'milestone' ? `${formatDate(task.reportingDate)} · reporting` : task.finish ? formatDate(task.finish) : task.isSummary ? 'From children' : 'Unknown'];
    cells.forEach((value, i) => { const td = document.createElement('td'); td.textContent = value; td.dataset.fields = ['owner assignment', 'start', 'finish reportingDate'][i]; tr.append(td); });
    tr.append(progressCell(task, result));
    const dependencyCell = document.createElement('td'); dependencyCell.textContent = dependencies || '—'; dependencyCell.dataset.fields = 'dependsOn'; tr.append(dependencyCell);
    const recordsCell = document.createElement('td');
    if (isWorkspace()) {
      const records = workspace.project.itemRecords || {}, data = Object.hasOwn(records, task.id) ? records[task.id] : { files: [], notes: [] }, button = document.createElement('button'), count = document.createElement('small');
      button.type = 'button'; button.className = 'text-button'; button.textContent = 'Files & notes'; button.dataset.workspaceAction = ''; button.setAttribute('aria-label', `Files and notes for ${itemReference(task)}`); button.addEventListener('click', () => { selectTab('records'); itemRecords.open(task.id); });
      count.textContent = `${data.files.length} ${data.files.length === 1 ? 'file' : 'files'} · ${data.notes.length} ${data.notes.length === 1 ? 'note' : 'notes'}`; recordsCell.append(button, count);
    } else recordsCell.textContent = '—';
    tr.append(recordsCell);
    const actions = document.createElement('td');
    if (isWorkspace()) {
      const edit = document.createElement('button'); edit.className = 'text-button'; edit.textContent = 'Edit'; edit.setAttribute('aria-label', `Edit ${task.number}: ${task.title}`); edit.dataset.workspaceAction = ''; edit.addEventListener('click', () => openTaskEditor(task)); actions.append(edit);
      actions.className = 'item-actions';
      if (['milestone', 'task'].includes(task.type)) {
        const level = task.type === 'milestone' ? 'task' : 'subtask', add = document.createElement('button'); add.type = 'button'; add.className = 'text-button'; add.textContent = `Add ${level}`; add.dataset.workspaceAction = ''; add.setAttribute('aria-label', `Add ${level} within ${task.number}: ${task.title}`); add.addEventListener('click', () => openTaskEditor(null, { level, parentId: task.id })); actions.append(add);
      }
    }
    tr.append(actions); $('taskRows').append(tr);
  }
  $('findings').replaceChildren();
  if (!result.findings.length) {
    const item = document.createElement('div'); item.className = 'all-clear';
    const icon = document.createElement('span'); icon.className = 'finding-icon'; icon.textContent = '✓';
    const p = document.createElement('p'); p.textContent = 'The register passed all supported structural checks.';
    const small = document.createElement('small'); small.textContent = 'Resource capacity and schedule feasibility have not been established.'; p.append(small);
    item.append(icon, p); $('findings').append(item);
  }
  for (const finding of result.findings) {
    const item = document.createElement('button'); item.type = 'button'; item.className = `finding finding-link ${finding.severity}`; item.dataset.findingAction = '';
    const icon = document.createElement('span'); icon.className = 'finding-icon'; icon.textContent = '!';
    const p = document.createElement('span'); p.className = 'finding-copy'; p.textContent = finding.message;
    const findingItem = selectedProject?.tasks.find(t => t.id === finding.taskId), itemLabel = findingItem ? itemReference(findingItem) : 'Project';
    const small = document.createElement('small'); small.textContent = `${itemLabel} · ${finding.rule} · ${finding.severity}`; p.append(small);
    const action = document.createElement('span'); action.className = 'finding-action'; action.textContent = isWorkspace() ? 'Review & fix →' : 'View item →';
    item.setAttribute('aria-label', `${finding.severity}: ${finding.message} ${itemLabel}. ${isWorkspace() ? 'Review and fix' : 'View read-only sample'}`);
    item.addEventListener('click', () => navigateFinding(finding));
    item.append(icon, p, action); $('findings').append(item);
  }
  itemRecords.refresh(); updateControls();
}
function progressCell(task, result) {
  const cell = document.createElement('td'); cell.dataset.fields = 'progress';
  const blocked = result.findings.find(finding => finding.rule === 'COMPLETION_DEPENDENCY' && finding.taskId === task.id);
  const label = task.progress === 1 ? 'Complete' : typeof task.progress === 'number' ? `${Math.round(task.progress * 100)}%` : 'Unknown';
  if (!isWorkspace() || task.isSummary) {
    cell.textContent = blocked ? 'Completion needs review' : label;
    if (task.isSummary) { const note = document.createElement('small'); note.textContent = 'From child items'; cell.append(note); }
    if (blocked) { const error = document.createElement('small'); error.className = 'progress-error'; error.textContent = blocked.message; cell.append(error); }
    return cell;
  }
  const form = document.createElement('form'), percentage = document.createElement('label'), input = document.createElement('input'), suffix = document.createElement('span'), completeLabel = document.createElement('label'), checkbox = document.createElement('input'), error = document.createElement('span');
  form.className = 'register-progress'; percentage.className = 'progress-percentage'; input.type = 'number'; input.min = '0'; input.max = '100'; input.step = 'any'; input.required = true; input.value = typeof task.progress === 'number' ? Number((task.progress * 100).toFixed(6)) : ''; input.dataset.progressInput = ''; input.dataset.workspaceAction = ''; input.setAttribute('aria-label', `Progress percentage for ${task.number}: ${task.title}`);
  suffix.textContent = '%'; percentage.append(input, suffix); completeLabel.className = 'complete-toggle'; checkbox.type = 'checkbox'; checkbox.checked = task.progress === 1; checkbox.dataset.workspaceAction = ''; checkbox.setAttribute('aria-label', `${blocked ? 'Reopen' : 'Complete'} ${task.number}: ${task.title}`); completeLabel.append(checkbox, document.createTextNode(blocked ? 'Reopen · 100% reported' : 'Complete')); percentage.hidden = checkbox.checked;
  error.className = 'progress-error'; error.id = `progress-error-${task.id}`; error.setAttribute('role', 'alert'); input.setAttribute('aria-describedby', error.id); cell.append(form, error); form.append(percentage, completeLabel);
  if (blocked) error.textContent = blocked.message;
  let timer; const projectFile = workspace.files.project, revision = workspace.revision;
  async function save(progress) {
    clearTimeout(timer);
    if (!cell.isConnected || workspace?.files.project !== projectFile) return;
    if (busy) { error.textContent = 'Another change is saving. Try this progress change again.'; return; }
    if (progress === task.progress) return;
    if (!workspace.project.teams) { checkbox.checked = task.progress === 1; percentage.hidden = checkbox.checked; input.value = Number((task.progress * 100).toFixed(6)); teamsUI.open(); return; }
    const retainFocus = form.contains(document.activeElement);
    try {
      const fields = taskChangeErrors(workspace.project, { ...task, progress }, 'update');
      if (Object.keys(fields).length) throw Object.assign(new Error(fields.progress || Object.values(fields)[0]), { fields });
      const result = await workspaceAction('save-task', { mode: 'update', expectedRevision: revision, task: { id: task.id, progress } }, { message: 'Progress saved automatically.' });
      if (result?.workspace && retainFocus) { const row = [...$('taskRows').children].find(row => row.dataset.taskId === task.id); row?.querySelector(progress === 1 ? 'input[type=checkbox]' : '[data-progress-input]')?.focus({ preventScroll: true }); }
    } catch (failure) {
      checkbox.checked = task.progress === 1; percentage.hidden = checkbox.checked; input.value = Number.isFinite(task.progress) ? Number((task.progress * 100).toFixed(6)) : ''; error.textContent = failure.fields?.progress || failure.message; input.setAttribute('aria-invalid', 'true');
    }
  }
  function saveNumber() { if (!input.reportValidity()) return; save(Number(input.value) / 100); }
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); error.textContent = ''; });
  // Allow a checkbox click to supersede a number blur in the same interaction.
  input.addEventListener('change', () => { clearTimeout(timer); timer = setTimeout(saveNumber, 180); });
  form.addEventListener('submit', event => { event.preventDefault(); clearTimeout(timer); saveNumber(); });
  checkbox.addEventListener('change', () => { clearTimeout(timer); save(checkbox.checked ? 1 : 0); });
  return cell;
}
async function preview() {
  const body = await api(`/api/project?sample=${encodeURIComponent(selectedSource)}`); selectedProject = body.sample;
  if (body.workspace) applyWorkspace(body.workspace); else renderProject(body.result);
}
async function workspaceAction(action, body = {}, { clearChat = false, message } = {}) {
  if (busy) return;
  saving = ['save-task', 'add-items', 'task', 'remove-task', 'save', 'item-record', 'link-files', 'file-type', 'copy-to-drive', 'teams'].includes(action);
  setBusy(true);
  try {
    const result = await post(`/api/workspace/${action}`, { expectedRevision: workspace?.revision, ...body });
    if (result.canceled) return result;
    if (result.workspace) applyWorkspace(result.workspace);
    if (clearChat) resetMessages();
    if (message) notice(result.workspace?.artifactError || message, result.workspace?.artifactError ? 'error' : 'success');
    if (result.projects) { applyProjectLibrary(result.projects); if (result.projects.warning) notice(result.projects.warning); }
    return result;
  } finally { saving = false; setBusy(false); }
}
function clearTaskErrors() {
  $('taskFormError').textContent = '';
  for (const id of Object.values(fieldIds)) { $(id).setCustomValidity(''); $(id).removeAttribute('aria-invalid'); $(id).classList.remove('finding-field-error', 'finding-field-warning'); $(`${id}Error`).textContent = ''; $(`${id}Error`).classList.remove('field-warning'); }
  $('selectedDependencies').classList.remove('finding-field-error', 'finding-field-warning');
}
function revealControl(control) {
  control.scrollIntoView({ block: 'center' }); control.focus({ preventScroll: true });
}
function highlightFindingRows(ids, field, severity) {
  const wanted = new Set(ids.map(id => String(id ?? ''))); let first;
  for (const row of $('taskRows').children) {
    const selected = wanted.has(row.dataset.taskId); row.classList.toggle('finding-row', selected); row.classList.toggle('finding-row-warning', selected && severity === 'warning');
    for (const cell of row.children) cell.classList.toggle('finding-cell', selected && (cell.dataset.fields || '').split(' ').includes(field));
    if (selected) first ??= row;
  }
  return first;
}
function highlightFindingField(field, finding, message) {
  const control = $(fieldIds[field] || 'taskTitle');
  if (control.disabled) { revealControl($('taskFindingContext')); return; }
  control.classList.add(finding.severity === 'warning' ? 'finding-field-warning' : 'finding-field-error');
  if (finding.severity === 'error') control.setAttribute('aria-invalid', 'true');
  const detail = $(`${control.id}Error`); detail.textContent = message; detail.classList.toggle('field-warning', finding.severity === 'warning');
  if (field === 'dependsOn') $('selectedDependencies').classList.add(finding.severity === 'warning' ? 'finding-field-warning' : 'finding-field-error');
  // A navigation highlight is guidance, not a new form constraint. Owner warnings remain optional.
  revealControl(control);
}
function navigateFinding(finding) {
  if (busy) return;
  if (isWorkspace() && !teamsUI.ready(() => navigateFinding(finding))) return;
  const target = findingTarget(selectedProject, finding), editable = isWorkspace();
  selectTab('register');
  const ids = target.itemIds || [target.itemId || target.parentId || finding.taskId];
  const row = highlightFindingRows(ids, target.field, finding.severity);
  const message = `${finding.severity === 'warning' ? 'Warning' : 'Error'}: ${finding.message}${target.message ? ` ${target.message}` : ''}`;
  if (editable && ['editor', 'add'].includes(target.view)) {
    const item = target.view === 'editor' ? workspace.project.tasks.find(t => t.id === target.itemId) : null;
    if (target.view === 'editor' && !item) return notice('This item is no longer available. Run local check again.');
    openTaskEditor(item, target.view === 'add' ? { level: target.level, parentId: target.parentId } : {});
    $('taskFindingContext').textContent = message; $('taskFindingContext').className = `finding-context ${finding.severity}`;
    highlightFindingField(target.field, finding, target.message || finding.message); return;
  }
  $('registerFindingMessage').textContent = `${message}${editable ? '' : ' This sample is read-only. Create or open a local project to make changes.'}`;
  $('registerFindingContext').className = `finding-context ${finding.severity}`;
  $('findingCsvActions').classList.toggle('hidden', !editable || target.field !== 'id');
  let progress = target.field === 'progress' && editable ? row?.querySelector('[data-progress-input]') : null;
  if (progress?.closest('[hidden]')) progress = row.querySelector('input[type=checkbox]');
  if (progress) { progress.classList.add(finding.severity === 'warning' ? 'finding-field-warning' : 'finding-field-error'); if (finding.severity === 'error') progress.setAttribute('aria-invalid', 'true'); row.querySelector('.progress-error').textContent = finding.message; revealControl(progress); }
  else if (row) revealControl(row); else if (target.view === 'files') revealControl($('projectMenu')); else revealControl($('registerFindingContext'));
}
function showTaskErrors(fields, summary = 'Correct the highlighted fields.') {
  clearTaskErrors(); let first;
  for (const [field, message] of Object.entries(fields || {})) {
    let id = fieldIds[field]; if (id && $(id).disabled) id = 'taskDependencyPicker';
    if (!id) continue;
    $(id).setCustomValidity(message); $(id).setAttribute('aria-invalid', 'true'); $(`${id}Error`).textContent = message; first ??= $(id);
  }
  $('taskFormError').textContent = summary; first?.reportValidity();
}
function taskCandidate() {
  let id = editingTask || 'R-PREVIEW'; while (!editingTask && workspace.project.tasks.some(t => t.id === id)) id += '-NEW';
  return { id, title: $('taskTitle').value.trim(), owner: '', assignment: taskAssignment?.value(), type: $('taskType').value, parentId: $('taskType').value === 'milestone' ? null : $('taskParent').value || null,
    reportingDate: $('taskType').value === 'milestone' ? readDateInput($('taskReportingDate')) : '', start: $('taskType').value === 'milestone' ? '' : readDateInput($('taskStart')), finish: $('taskType').value === 'milestone' ? '' : readDateInput($('taskFinish')), progress: editingTask ? workspace.project.tasks.find(task => task.id === editingTask).progress : 0, dependsOn: [...selectedDependencies] };
}
function editorProject() {
  const item = taskCandidate(), tasks = workspace.project.tasks.map(t => t.id === item.id ? item : t); if (!editingTask) tasks.push(item);
  return hierarchyProject({ ...workspace.project, tasks });
}
function renderDependencies() {
  const candidate = taskCandidate(), project = editorProject(), scope = $('dependencyScope').value;
  const allowedScope = scope ? descendantIds(project.tasks, scope) : null;
  const choices = dependencyChoices(project, candidate).filter(t => (!allowedScope || allowedScope.has(t.id)) && !selectedDependencies.has(t.id));
  $('taskDependencyPicker').replaceChildren(new Option('Select a predecessor…', ''), ...choices.map(t => new Option(`${t.number} ${t.title} · ${t.type}`, t.id)));
  $('selectedDependencies').replaceChildren();
  if (!selectedDependencies.size) $('selectedDependencies').textContent = 'No predecessors selected.';
  for (const id of selectedDependencies) {
    const item = project.tasks.find(t => t.id === id), chip = document.createElement('span'), remove = document.createElement('button'); chip.className = 'dependency-chip';
    chip.append(document.createTextNode(item ? `${item.number} ${item.title}` : 'Missing predecessor')); remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `Remove dependency ${item?.number || ''} ${item?.title || 'missing predecessor'}`);
    remove.addEventListener('click', () => { selectedDependencies.delete(id); clearTaskErrors(); renderDependencies(); }); chip.append(remove); $('selectedDependencies').append(chip);
  }
}
function refreshTaskContext(parentId = $('taskParent').value) {
  const type = $('taskType').value, parentType = type === 'subtask' ? 'task' : 'milestone';
  const parents = workspace.project.tasks.filter(t => t.type === parentType && t.id !== editingTask);
  $('taskParent').replaceChildren(new Option(`Select a ${parentType}…`, ''), ...parents.map(t => new Option(`${t.number} ${t.title}`, t.id)));
  $('taskParent').value = parents.some(t => t.id === parentId) ? parentId : parents.length === 1 ? parents[0].id : '';
  $('taskParentField').classList.toggle('hidden', Boolean(quickLevel) || type === 'milestone'); $('taskParent').disabled = Boolean(quickLevel) || type === 'milestone'; $('taskParent').required = !quickLevel && type !== 'milestone';
  $('taskParentLabel').textContent = `Within ${parentType}`;
  const item = editorProject().tasks.find(t => t.id === taskCandidate().id), summary = Boolean(item?.isSummary);
  $('taskReportingDateField').classList.toggle('hidden', type !== 'milestone');
  setDateDisabled($('taskReportingDate'), type !== 'milestone'); $('taskReportingDate').required = type === 'milestone';
  $('taskStartField').classList.toggle('hidden', type === 'milestone'); $('taskFinishField').classList.toggle('hidden', type === 'milestone');
  for (const id of ['taskStart', 'taskFinish']) { setDateDisabled($(id), summary); $(id).required = !summary; }
  if (summary) { setDateInputValue($('taskStart'), type === 'milestone' ? '' : item.start); setDateInputValue($('taskFinish'), type === 'milestone' ? '' : item.finish); }
  $('summaryHelp').classList.toggle('hidden', !summary);
  $('summaryHelp').textContent = type === 'milestone' ? 'Progress is calculated from the tasks and subtasks within this milestone.' : 'Dates and progress are calculated from the subtasks.';
  const milestone = type === 'milestone' ? null : milestoneFor(workspace.project.tasks, taskCandidate());
  const deadline = dateValue(milestone?.reportingDate) !== null ? milestone.reportingDate : '';
  for (const id of ['taskStart', 'taskFinish']) setDateMaximum($(id), deadline);
  $('milestoneDateHelp').classList.toggle('hidden', type === 'milestone');
  $('milestoneDateHelp').textContent = deadline ? `Start and finish must be on or before ${milestone.number} ${milestone.title} reporting date: ${formatDate(deadline)}.` : 'Choose a parent whose milestone has a reporting date before saving this item.';
  $('dependencyScope').replaceChildren(...scopeChoices(workspace.project, taskCandidate()).map(s => new Option(s.label, s.id)));
  renderDependencies();
}
function openTaskEditor(task = null, { level, parentId } = {}) {
  if (busy || !isWorkspace()) return;
  if (!teamsUI.ready(() => openTaskEditor(task ? workspace.project.tasks.find(t => t.id === task.id) : null, { level, parentId }))) return;
  editingTask = task?.id || null; editorRevision = workspace.revision;
  quickLevel = !task && level ? level : null; quickParent = quickLevel ? workspace.project.tasks.find(item => item.id === parentId) : null;
  $('taskForm').reset(); clearTaskErrors(); selectedDependencies = new Set(task?.dependsOn || []);
  $('taskFindingContext').classList.add('hidden'); $('taskFindingContext').textContent = '';
  $('taskDialogTitle').textContent = task ? `Edit ${task.type} ${task.number}` : quickLevel ? `Add ${quickLevel}` : 'Add Item';
  $('taskType').closest('label').classList.toggle('hidden', Boolean(quickLevel)); $('taskType').disabled = Boolean(quickLevel);
  $('taskPlacement').classList.toggle('hidden', !quickParent); $('taskPlacement').textContent = quickParent ? `Within ${quickParent.type} ${quickParent.number}: ${quickParent.title}` : '';
  $('taskTitle').value = task?.title || '';
  taskAssignment = assignmentPicker($('taskAssignmentHost'), workspace.project.teams, task?.assignment || defaultAssignment(workspace.project.teams, workspace.project.tasks.find(t => t.id === parentId)?.assignment?.teamId), clearTaskErrors, { id: 'taskAssignment' });
  taskAssignment.control.setAttribute('aria-describedby', 'taskAssignmentError');
  $('taskType').value = task?.type || level || (workspace.project.tasks.some(t => t.type === 'milestone') ? 'task' : 'milestone'); setDateInputValue($('taskReportingDate'), task?.reportingDate || ''); setDateInputValue($('taskStart'), task?.type === 'milestone' ? '' : task?.start || ''); setDateInputValue($('taskFinish'), task?.type === 'milestone' ? '' : task?.finish || '');
  $('taskSaveHelp').textContent = 'Valid changes save automatically when you finish this item.';
  $('applyTask').textContent = task ? 'Done' : 'Add item';
  refreshTaskContext(task?.parentId || parentId || null);
  $('removeTask').classList.toggle('hidden', !task); $('taskDialog').showModal(); $('taskTitle').focus();
}
async function refreshModels() {
  hasModels = false; setBusy(busy); $('model').replaceChildren(new Option('Loading available models…', ''));
  try {
    const body = await api('/api/models'); $('model').replaceChildren(...body.models.map(m => new Option(m.name, m.id)));
    hasModels = true; $('chatStatus').textContent = 'Ready · using ChatGPT plan';
  } catch (error) { $('model').replaceChildren(new Option('No model loaded', '')); notice(error.message); $('chatStatus').textContent = 'Reconnect or refresh the model list'; }
  setBusy(busy);
}
async function loadSession() {
  session = await api('/api/session');
  $('signedOutControls').classList.toggle('hidden', session.connected); $('signedInControls').classList.toggle('hidden', !session.connected);
  $('connectionDot').classList.toggle('connected', session.connected); $('connectionTitle').textContent = session.connected ? 'ChatGPT connected' : 'Connect your AI';
  $('connectionDetail').textContent = session.connected ? session.account.email || session.account.name : 'Connect for AI assistance. Local project files and tools work without signing in.';
  $('accountChoice').replaceChildren(new Option('Connect a new ChatGPT account', ''), ...session.registrations.map(r => new Option(`${r.label} · ${r.suffix}`, r.id)));
  $('accountChoice').classList.toggle('hidden', !session.registrations.length); $('accountChoiceLabel').classList.toggle('hidden', !session.registrations.length);
  if (session.registrations.length) $('accountChoice').value = session.registrations.at(-1).id;
  if (session.flash) { notice(session.flash.message, session.flash.kind); if (session.flash.firstConnection && session.flash.kind === 'success') $('planDialog').showModal(); }
  if (session.workspace) applyWorkspace(session.workspace);
  else if (['baseline', 'dependency-error'].includes(session.sampleId)) selectedSource = session.sampleId;
  applyProjectLibrary(session.projects);
  if (session.messages?.length) for (const m of session.messages) addMessage(m.role, m.text, m.role === 'assistant' ? 'Completed' : '');
  if (session.connected) await refreshModels(); else { hasModels = false; $('chatStatus').textContent = 'Sign in to start an AI conversation'; setBusy(false); }
}
async function sendMessage(message) {
  if (busy) return;
  if (!session.connected || !hasModels) { notice('Connect ChatGPT and load an available model to chat. The project controls work without sign-in.'); return; }
  if (!message.trim()) return;
  addMessage('user', message); $('message').value = '';
  const reply = addMessage('assistant', '', 'Working…'); controller = new AbortController(); setBusy(true);
  let terminal = false, succeeded = false;
  try {
    const response = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ea-csrf': session.csrf }, body: JSON.stringify({ message, model: $('model').value, sampleId: selectedSource }), signal: controller.signal });
    if (!response.ok) { const body = await response.json(); throw new Error(body.error); }
    const decoder = new TextDecoder(); let buffer = '';
    const handle = event => {
      if (event.type === 'status') { $('chatStatus').textContent = event.message; reply.status.textContent = event.message; }
      if (event.type === 'delta') reply.body.textContent += event.text;
      if (event.type === 'workspace_update') { applyWorkspace(event.workspace); if (event.projects) applyProjectLibrary(event.projects); }
      if (event.type === 'tool_result' || event.type === 'tool_activity') {
        if (event.type === 'tool_result') renderProject(event.result, 'ai_tool');
        const note = document.createElement('div'); note.className = 'tool-note';
        note.textContent = event.type === 'tool_result' ? `Validation completed · ${event.result.taskCount} tasks · ${event.result.errors} errors · ${event.result.warnings} warnings` : `${event.name} · ${event.message || 'Completed'}`;
        reply.article.insertBefore(note, reply.status);
      }
      if (event.type === 'done') { terminal = true; succeeded = true; reply.status.textContent = 'Completed · using ChatGPT plan'; if (!reply.body.textContent && event.text) reply.body.textContent = event.text; }
      if (event.type === 'error') { terminal = true; throw new Error(event.message); }
      $('messages').scrollTop = $('messages').scrollHeight;
    };
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true }); let index;
      while ((index = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, index); buffer = buffer.slice(index + 1); if (line.trim()) handle(JSON.parse(line)); }
    }
    buffer += decoder.decode(); if (buffer.trim()) handle(JSON.parse(buffer));
    if (!terminal) throw new Error('The local stream ended before completion.');
  } catch (error) {
    reply.article.classList.add('failed'); reply.status.textContent = error.name === 'AbortError' ? 'Stopped · partial text is not a completed answer' : `Not completed · ${error.message}`;
    if (!reply.body.textContent) reply.body.textContent = error.name === 'AbortError' ? 'The response was stopped before completion.' : error.message;
    if (!$('message').value) $('message').value = message;
  } finally {
    // An interrupted stream may already have saved a requested change. Read back actual state.
    try { const body = await api('/api/workspace'); if (body.workspace) applyWorkspace(body.workspace, isWorkspace()); } catch (error) { notice(error.message); }
    controller = null; setBusy(false); $('chatStatus').textContent = succeeded ? 'Ready · using ChatGPT plan' : 'Response not completed · retry or reconnect'; $('message').focus();
  }
}
$('projectMenu').addEventListener('click', async () => { $('projectsDialog').showModal(); try { await refreshProjectLibrary(); } catch (error) { $('projectListStatus').textContent = error.message; } });
$('closeProjects').addEventListener('click', () => $('projectsDialog').close());
function openNewProject(storage = 'local') { $('projectsDialog').close(); $('projectForm').reset(); newTeamEditor = rosterEditor($('newProjectTeams'), [{ id: crypto.randomUUID(), name: 'Project team', members: [] }]); $('projectStorage').value = storage; $('projectFormError').textContent = ''; $('projectDialog').showModal(); driveProjects.refresh(); }
$('newProject').addEventListener('click', () => openNewProject());
$('cancelProject').addEventListener('click', () => $('projectDialog').close());
$('projectForm').addEventListener('submit', async event => {
  event.preventDefault();
  const teamError = newTeamEditor?.validate(); if (teamError) { $('projectFormError').textContent = teamError; return; }
  newTeamEditor?.setDisabled(true);
  try { const result = await workspaceAction('create', { name: $('newProjectName').value, description: $('newProjectDescription').value, template: $('projectTemplate').value, storage: $('projectStorage').value, teams: newTeamEditor.value() }, { clearChat: true, message: $('projectStorage').value === 'google-drive' ? 'Project created in your Drive folder. Google Drive for desktop handles cloud sync.' : 'Project files created. Use Show folder to find them in File Explorer.' }); if (result && !result.canceled) $('projectDialog').close(); }
  catch (error) { $('projectFormError').textContent = error.message; }
  finally { newTeamEditor?.setDisabled(false); }
});
$('openProject').addEventListener('click', async () => { try { const result = await workspaceAction('import', {}, { clearChat: true, message: 'Project added to your list.' }); if (result?.workspace) $('projectsDialog').close(); } catch (error) { $('projectListStatus').textContent = error.message; notice(error.message); } });
$('refreshProject').addEventListener('click', () => workspaceAction('reload', {}, { clearChat: true, message: 'Project refreshed from disk.' }).catch(error => notice(error.message)));
$('retryFileUpdates').addEventListener('click', () => workspaceAction('save', {}, { message: 'Project file updates retried.' }).catch(error => notice(error.message)));
async function chooseProjectSource(source) {
  if (busy || !['workspace', 'baseline', 'dependency-error'].includes(source) || source === 'workspace' && !workspace) return;
  $('projectsDialog').close(); setBusy(true);
  const previous = selectedSource;
  try { await post('/api/chat/reset'); resetMessages(); selectedSource = source; await preview(); }
  catch (error) { selectedSource = previous; notice(error.message); }
  finally { setBusy(false); }
}
for (const button of document.querySelectorAll('[data-source]')) button.addEventListener('click', () => chooseProjectSource(button.dataset.source));
for (const [id, key] of [['showFolder', 'folder'], ['openRegister', 'register'], ['openGantt', 'gantt']]) $(id).addEventListener('click', () => workspaceAction('file', { key }).catch(error => notice(error.message)));
const itemBuilder = createItemBuilder({ getWorkspace: () => workspace, save: (items, revision) => workspaceAction('add-items', { items, expectedRevision: revision }, { message: 'Items added and saved automatically.' }), onSaved: changed => { selectTab('register'); if (!changed) notice('Milestone selected. No new items were added.', 'success'); } });
$('addItem').addEventListener('click', () => { if (!busy && isWorkspace() && teamsUI.ready(() => itemBuilder.open())) itemBuilder.open(); });
$('findingOpenCsv').addEventListener('click', () => workspaceAction('file', { key: 'register' }).catch(error => notice(error.message)));
$('findingReload').addEventListener('click', () => $('refreshProject').click());
$('findingBack').addEventListener('click', () => revealControl($('findingsHeading')));
$('taskType').addEventListener('change', () => { clearTaskErrors(); refreshTaskContext(); });
$('taskParent').addEventListener('change', () => { clearTaskErrors(); refreshTaskContext(); });
$('dependencyScope').addEventListener('change', renderDependencies);
$('taskDependencyPicker').addEventListener('change', () => { if ($('taskDependencyPicker').value) selectedDependencies.add($('taskDependencyPicker').value); clearTaskErrors(); renderDependencies(); });
for (const id of Object.values(fieldIds)) $(id).addEventListener('input', clearTaskErrors);
$('cancelTask').addEventListener('click', () => $('taskDialog').close());
$('taskForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const task = taskCandidate(), mode = editingTask ? 'update' : 'create';
  const fields = taskChangeErrors(workspace.project, task, mode);
  if (Object.keys(fields).length) { showTaskErrors(fields); return; }
  if (!editingTask) delete task.id;
  try {
    const result = await workspaceAction('save-task', { mode, expectedRevision: editorRevision, task }, { message: 'Changes saved automatically.' });
    if (result?.workspace) { $('taskDialog').close(); selectTab('register'); }
  } catch (error) { showTaskErrors(error.fields, error.message); }
});
$('removeTask').addEventListener('click', async () => {
  const item = workspace.project.tasks.find(t => t.id === editingTask);
  if (!editingTask || !confirm(`Remove ${item.number} ${item.title}? This writes the change to the CSV register.`)) return;
  try { await workspaceAction('remove-task', { id: editingTask, expectedRevision: editorRevision, persist: true }, { message: 'Item removed from the saved CSV register.' }); $('taskDialog').close(); } catch (error) { $('taskFormError').textContent = error.message; }
});
for (const id of ['taskDialog', 'projectDialog', 'projectsDialog']) $(id).addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('signIn').addEventListener('click', async () => { try { $('signIn').disabled = true; const result = await post('/api/auth/start', { registrationId: $('accountChoice').value || null }); if (result.openedExternally) { notice('Finish sign-in in your system browser. This window will update when sign-in returns.', 'success'); $('signIn').disabled = false; } else location.assign(result.url); } catch (error) { notice(error.message); $('signIn').disabled = false; } });
$('signOut').addEventListener('click', async () => { setBusy(true); try { const body = await post('/api/auth/logout'); sessionStorage.setItem('ea-signout-note', body.message); location.reload(); } catch (error) { notice(error.message); setBusy(false); } });
$('refreshModels').addEventListener('click', refreshModels);
$('preview').addEventListener('click', () => preview().catch(error => notice(error.message)));
$('chatForm').addEventListener('submit', event => { event.preventDefault(); sendMessage($('message').value); });
$('message').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage($('message').value); } });
$('stop').addEventListener('click', () => controller?.abort());
document.querySelectorAll('[data-prompt]').forEach(button => button.addEventListener('click', () => { $('message').value = button.dataset.prompt; if (session?.connected) sendMessage(button.dataset.prompt); else { $('message').focus(); notice('Continue with ChatGPT to send this prompt, or use Run local check.'); } }));
$('newChat').addEventListener('click', async () => { try { await post('/api/chat/reset'); resetMessages(); $('message').value = ''; $('message').focus(); } catch (error) { notice(error.message); } });
$('dismissNotice').addEventListener('click', () => $('notice').classList.add('hidden'));
$('closePlanDialog').addEventListener('click', () => $('planDialog').close());
function selectTab(which) {
  if (!projectTabs.includes(which)) return;
  currentTab = which;
  for (const id of projectTabs) { $(id + 'Tab').setAttribute('aria-selected', String(id === which)); $(id + 'Tab').tabIndex = id === which ? 0 : -1; $(id + 'Tab').classList.toggle('active', id === which); $(id + 'View').classList.toggle('hidden', id !== which); }
  if (which === 'records') itemRecords.refresh();
}
for (const id of projectTabs) {
  $(id + 'Tab').addEventListener('click', () => selectTab(id));
  $(id + 'Tab').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); const index = projectTabs.indexOf(id), next = event.key === 'Home' ? 0 : event.key === 'End' ? projectTabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + projectTabs.length) % projectTabs.length;
    selectTab(projectTabs[next]); $(currentTab + 'Tab').focus();
  });
}
try {
  await loadSession(); await preview();
  if (savedProjects.restoreError) { notice(savedProjects.restoreError); if (!$('planDialog').open) $('projectsDialog').showModal(); }
  else if (savedProjects.warning) notice(savedProjects.warning);
  const signoutNote = sessionStorage.getItem('ea-signout-note'); if (signoutNote) { notice(signoutNote, 'success'); sessionStorage.removeItem('ea-signout-note'); }
} catch (error) { notice(error.message || 'The local app could not be initialized. Reload the page.'); }
