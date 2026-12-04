import { ganttSvg } from '/gantt.mjs';
const $ = id => document.getElementById(id);
let session, workspace, selectedProject, busy = false, controller, currentTab = 'timeline', hasModels = false, editingTask = null, editorRevision;
const isWorkspace = () => $('sample').value === 'workspace' && Boolean(workspace);
function notice(message, kind = 'error') { $('noticeText').textContent = message; $('notice').classList.toggle('success', kind === 'success'); $('notice').classList.remove('hidden'); }
async function api(url, options = {}) {
  const headers = { ...(options.method ? { 'content-type': 'application/json', 'x-ea-csrf': session?.csrf } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'The request could not be completed.');
  return body;
}
const post = (url, data = {}) => api(url, { method: 'POST', body: JSON.stringify(data) });
function updateControls() {
  for (const button of document.querySelectorAll('[data-file-action]')) button.disabled = busy || !session?.fileToolsAvailable;
  for (const button of document.querySelectorAll('[data-workspace-action]')) button.disabled = busy || !isWorkspace();
  $('registerHint').textContent = isWorkspace() ? 'Edit a task, then save the project files.' : 'Sample register · read-only';
  $('saveProject').textContent = workspace?.dirty && isWorkspace() ? 'Save project •' : 'Save project';
}
function setBusy(value) {
  busy = value; document.body.classList.toggle('busy', value);
  $('send').disabled = value || !session?.connected || !hasModels;
  $('stop').classList.toggle('hidden', !controller); $('send').classList.toggle('hidden', Boolean(controller));
  for (const id of ['sample', 'model', 'newChat', 'signIn', 'signOut', 'refreshModels', 'preview', 'accountChoice', 'createProject', 'applyTask', 'removeTask', 'cancelTask', 'cancelProject']) $(id).disabled = value;
  updateControls();
}
function resetMessages() { document.querySelectorAll('.message').forEach(m => m.remove()); $('welcome').classList.remove('hidden'); }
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
  let option = $('sample').querySelector('option[value="workspace"]');
  if (state) {
    if (!option) { option = new Option('', 'workspace'); $('sample').prepend(option); }
    option.textContent = `${state.project.name} · local files`;
    $('fileDetails').classList.remove('hidden'); $('fileIntro').classList.add('hidden');
    $('folderPath').textContent = state.folder; $('folderPath').title = state.folder;
    $('saveState').textContent = state.dirty ? 'Unsaved changes · draft is in memory' : 'Register saved on disk';
    $('saveState').classList.toggle('unsaved', state.dirty);
    $('artifactError').textContent = state.artifactError || ''; $('artifactError').classList.toggle('hidden', !state.artifactError);
    if (select) { $('sample').value = 'workspace'; selectedProject = state.project; renderProject(state.result, 'project_files'); }
  }
  updateControls();
}
function renderProject(result, source = 'local_preview') {
  $('projectName').textContent = selectedProject?.name || result.name;
  $('projectDescription').textContent = selectedProject?.description || (isWorkspace() ? 'Your project files, in a folder you control.' : 'Synthetic project for trying the tools.');
  $('projectKind').textContent = isWorkspace() ? workspace.dirty ? 'Unsaved draft' : 'Local files' : 'Synthetic sample';
  $('taskCount').textContent = result.taskCount;
  $('completion').textContent = result.completion === null ? '—' : `${Math.round(result.completion * 100)}%`;
  $('validationStatus').textContent = result.status === 'PASS' ? 'Passed' : result.status === 'FAIL' ? 'Issues found' : 'Review';
  $('validationStatus').className = result.status === 'PASS' ? 'pass' : 'fail';
  $('sourceBadge').textContent = source === 'ai_tool' ? 'AI tool call · local result' : isWorkspace() ? 'Local draft · no AI usage' : 'Sample preview · no AI usage';
  $('findingCount').textContent = `${result.errors} errors · ${result.warnings} warnings`; $('progressBasis').textContent = result.completionBasis;
  // The shared renderer XML-escapes project strings and emits no scripts.
  $('chart').innerHTML = ganttSvg(result.chart, result.name);
  if (!$('chart').firstChild) $('chart').textContent = result.chart ? 'The timeline exceeds the ten-year display limit. The task register remains available.' : 'Add dated tasks to build the Gantt view.';
  $('taskRows').replaceChildren();
  for (const task of selectedProject?.tasks ?? result.chart?.tasks ?? []) {
    const tr = document.createElement('tr'), title = document.createElement('td'), id = document.createElement('small'); id.textContent = task.id;
    title.append(id, document.createTextNode(task.title)); tr.append(title);
    for (const value of [task.owner || 'Unassigned', task.start || 'Unknown', task.finish || 'Unknown', typeof task.progress === 'number' ? `${Math.round(task.progress * 100)}%` : 'Unknown', task.dependsOn.join('; ') || '—']) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
    const actions = document.createElement('td');
    if (isWorkspace()) { const edit = document.createElement('button'); edit.className = 'text-button'; edit.textContent = 'Edit'; edit.setAttribute('aria-label', `Edit ${task.id}: ${task.title}`); edit.dataset.workspaceAction = ''; edit.addEventListener('click', () => openTaskEditor(task)); actions.append(edit); }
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
    const item = document.createElement('div'); item.className = `finding ${finding.severity}`;
    const icon = document.createElement('span'); icon.className = 'finding-icon'; icon.textContent = '!';
    const p = document.createElement('p'); p.textContent = finding.message;
    const small = document.createElement('small'); small.textContent = `${finding.taskId || 'Register'} · ${finding.rule} · ${finding.severity}`; p.append(small);
    item.append(icon, p); $('findings').append(item);
  }
  updateControls();
}
async function preview() {
  const body = await api(`/api/project?sample=${encodeURIComponent($('sample').value)}`); selectedProject = body.sample;
  if (body.workspace) applyWorkspace(body.workspace); else renderProject(body.result);
}
async function workspaceAction(action, body = {}, { clearChat = false, message } = {}) {
  if (busy) return;
  setBusy(true);
  try {
    const result = await post(`/api/workspace/${action}`, { expectedRevision: workspace?.revision, ...body });
    if (result.canceled) return result;
    if (result.workspace) applyWorkspace(result.workspace);
    if (clearChat) resetMessages();
    if (message) notice(result.workspace?.artifactError || message, result.workspace?.artifactError ? 'error' : 'success');
    return result;
  } finally { setBusy(false); }
}
function openTaskEditor(task = null) {
  if (busy || !isWorkspace()) return;
  editingTask = task?.id || null; editorRevision = workspace.revision;
  $('taskForm').reset(); $('taskFormError').textContent = ''; $('taskDialogTitle').textContent = task ? 'Edit task' : 'Add task';
  $('taskId').value = task?.id || ''; $('taskId').readOnly = Boolean(task);
  $('taskTitle').value = task?.title || ''; $('taskOwner').value = task?.owner || '';
  $('taskType').value = task?.type || 'task'; $('taskStart').value = task?.start || ''; $('taskFinish').value = task?.finish || '';
  $('taskProgress').value = task && task.progress === null ? '' : Number(((task?.progress || 0) * 100).toFixed(6));
  $('taskDependencies').value = task?.dependsOn.join('; ') || '';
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
  if (session.sampleId && [...$('sample').options].some(o => o.value === session.sampleId)) $('sample').value = session.sampleId;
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
    const response = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ea-csrf': session.csrf }, body: JSON.stringify({ message, model: $('model').value, sampleId: $('sample').value }), signal: controller.signal });
    if (!response.ok) { const body = await response.json(); throw new Error(body.error); }
    const decoder = new TextDecoder(); let buffer = '';
    const handle = event => {
      if (event.type === 'status') { $('chatStatus').textContent = event.message; reply.status.textContent = event.message; }
      if (event.type === 'delta') reply.body.textContent += event.text;
      if (event.type === 'workspace_update') applyWorkspace(event.workspace);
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
    // An interrupted stream may already have applied a draft edit. Read back actual state.
    try { const body = await api('/api/workspace'); if (body.workspace) applyWorkspace(body.workspace, isWorkspace()); } catch (error) { notice(error.message); }
    controller = null; setBusy(false); $('chatStatus').textContent = succeeded ? 'Ready · using ChatGPT plan' : 'Response not completed · retry or reconnect'; $('message').focus();
  }
}
$('newProject').addEventListener('click', () => { $('projectForm').reset(); $('projectFormError').textContent = ''; $('projectDialog').showModal(); });
$('cancelProject').addEventListener('click', () => $('projectDialog').close());
$('projectForm').addEventListener('submit', async event => {
  event.preventDefault();
  try { const result = await workspaceAction('create', { name: $('newProjectName').value, description: $('newProjectDescription').value, template: $('projectTemplate').value }, { clearChat: true, message: 'Project files created. Use Show folder to find them in File Explorer.' }); if (result && !result.canceled) $('projectDialog').close(); }
  catch (error) { $('projectFormError').textContent = error.message; }
});
$('openProject').addEventListener('click', () => workspaceAction('open', {}, { clearChat: true, message: 'Project files opened.' }).catch(error => notice(error.message)));
$('saveProject').addEventListener('click', () => workspaceAction('save', {}, { message: 'Register saved. Gantt and validation files refreshed.' }).catch(error => notice(error.message)));
$('reloadProject').addEventListener('click', () => workspaceAction('reload', {}, { clearChat: true, message: 'Project reloaded from its saved files.' }).catch(error => notice(error.message)));
for (const [id, key] of [['showFolder', 'folder'], ['openRegister', 'register'], ['openGantt', 'gantt']]) $(id).addEventListener('click', () => workspaceAction('file', { key }).catch(error => notice(error.message)));
$('addTask').addEventListener('click', () => openTaskEditor());
$('cancelTask').addEventListener('click', () => $('taskDialog').close());
$('taskForm').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await workspaceAction('task', { mode: editingTask ? 'update' : 'create', expectedRevision: editorRevision, task: { id: $('taskId').value, title: $('taskTitle').value, owner: $('taskOwner').value, type: $('taskType').value, start: $('taskStart').value, finish: $('taskFinish').value, progress: Number($('taskProgress').value) / 100, dependsOn: $('taskDependencies').value.split(';').map(x => x.trim()).filter(Boolean) } });
    $('taskDialog').close(); selectTab('register');
  } catch (error) { $('taskFormError').textContent = error.message; }
});
$('removeTask').addEventListener('click', async () => {
  if (!editingTask || !confirm(`Remove ${editingTask} from the draft? Save project is required to change the CSV.`)) return;
  try { await workspaceAction('remove-task', { id: editingTask, expectedRevision: editorRevision }); $('taskDialog').close(); } catch (error) { $('taskFormError').textContent = error.message; }
});
for (const id of ['taskDialog', 'projectDialog']) $(id).addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('signIn').addEventListener('click', async () => { try { $('signIn').disabled = true; const result = await post('/api/auth/start', { registrationId: $('accountChoice').value || null }); if (result.openedExternally) { notice('Finish sign-in in your system browser. This window will update when sign-in returns.', 'success'); $('signIn').disabled = false; } else location.assign(result.url); } catch (error) { notice(error.message); $('signIn').disabled = false; } });
$('signOut').addEventListener('click', async () => { setBusy(true); try { const body = await post('/api/auth/logout'); sessionStorage.setItem('ea-signout-note', body.message); location.reload(); } catch (error) { notice(error.message); setBusy(false); } });
$('refreshModels').addEventListener('click', refreshModels);
$('preview').addEventListener('click', () => preview().catch(error => notice(error.message)));
$('sample').addEventListener('change', async () => { try { await post('/api/chat/reset'); resetMessages(); await preview(); } catch (error) { notice(error.message); } });
$('chatForm').addEventListener('submit', event => { event.preventDefault(); sendMessage($('message').value); });
$('message').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage($('message').value); } });
$('stop').addEventListener('click', () => controller?.abort());
document.querySelectorAll('[data-prompt]').forEach(button => button.addEventListener('click', () => { $('message').value = button.dataset.prompt; if (session?.connected) sendMessage(button.dataset.prompt); else { $('message').focus(); notice('Continue with ChatGPT to send this prompt, or use Run local check.'); } }));
$('newChat').addEventListener('click', async () => { try { await post('/api/chat/reset'); resetMessages(); $('message').value = ''; $('message').focus(); } catch (error) { notice(error.message); } });
$('dismissNotice').addEventListener('click', () => $('notice').classList.add('hidden'));
$('closePlanDialog').addEventListener('click', () => $('planDialog').close());
function selectTab(which) {
  currentTab = which;
  for (const id of ['timeline', 'register']) { $(id + 'Tab').setAttribute('aria-selected', String(id === which)); $(id + 'Tab').tabIndex = id === which ? 0 : -1; $(id + 'Tab').classList.toggle('active', id === which); $(id + 'View').classList.toggle('hidden', id !== which); }
}
for (const id of ['timeline', 'register']) { $(id + 'Tab').addEventListener('click', () => selectTab(id)); $(id + 'Tab').addEventListener('keydown', event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); selectTab(currentTab === 'timeline' ? 'register' : 'timeline'); $(currentTab + 'Tab').focus(); } }); }
try {
  await loadSession(); await preview();
  const signoutNote = sessionStorage.getItem('ea-signout-note'); if (signoutNote) { notice(signoutNote, 'success'); sessionStorage.removeItem('ea-signout-note'); }
} catch (error) { notice(error.message || 'The local app could not be initialized. Reload the page.'); }
