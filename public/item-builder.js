import { assignmentPicker } from '/team-ui.js';
import { defaultAssignment } from '/teams.mjs';
import { hierarchyProject, dependencyChoices, scopeChoices, descendantIds } from '/hierarchy.mjs';
import { itemBatchErrors } from '/project.mjs';
import { formatDate } from '/date-format.mjs';
import { builderFindingTargets } from '/finding-navigation.mjs';
import { enhanceDateInput, readDateInput, setDateMaximum, setDateDisabled } from '/date-input.js';

const $ = id => document.getElementById(id);
const element = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; };
const draftItem = (type, parentId = null) => ({ id: `R-${crypto.randomUUID()}`, type, parentId, title: '', owner: '', reportingDate: '', start: '', finish: '', progress: 0, dependsOn: [] });

export function createItemBuilder({ getWorkspace, save, onSaved }) {
  const dialog = $('itemBuilderDialog'), form = $('itemBuilderForm'), selection = $('builderMilestone');
  let base, milestone, tasks, controls, cards, pending = false;
  const selectedId = () => selection.value === 'new' ? milestone.id : selection.value;
  function items() {
    const result = selection.value === 'new' ? [{ ...milestone }] : [];
    for (const task of tasks) {
      result.push({ ...task.item, parentId: selectedId() });
      for (const subtask of task.children) result.push({ ...subtask.item, parentId: task.item.id });
    }
    return result;
  }
  const project = () => hierarchyProject({ ...base.project, tasks: [...base.project.tasks, ...items()] });
  function clearErrors() {
    $('builderError').textContent = '';
    $('builderErrorSummary').replaceChildren(); $('builderErrorSummary').hidden = true;
    selection.setCustomValidity(''); selection.removeAttribute('aria-invalid'); $('builderMilestoneError').textContent = '';
    selection.closest('.builder-milestone-section').classList.remove('builder-section-invalid');
    for (const card of cards.values()) { card.card.classList.remove('builder-section-invalid'); card.error.textContent = ''; }
    for (const fields of controls.values()) for (const { input, error } of fields.values()) { input.setCustomValidity(''); input.removeAttribute('aria-invalid'); error.textContent = ''; }
  }
  function field(record, key, label, type = 'text', required = false, limit = 300) {
    const wrapper = element('label'), caption = element('span', '', label), input = element('input'), error = element('span', 'field-error');
    input.id = `builder-${record.id}-${key}`; input.type = type; input.required = required; input.value = record[key] || ''; input.maxLength = limit; input.setAttribute('aria-label', `${label} for new ${record.type}`);
    error.id = `${input.id}-error`; input.setAttribute('aria-describedby', error.id); error.setAttribute('aria-live', 'polite');
    if (!controls.has(record.id)) controls.set(record.id, new Map()); controls.get(record.id).set(key, { input, error, wrapper });
    wrapper.append(caption, input, error); if (type === 'date') enhanceDateInput(input);
    input.addEventListener('input', () => {
      record[key] = type === 'date' ? readDateInput(input) : input.value.trim(); clearErrors();
      if (type !== 'date' || record[key] || !input.value) refresh();
    });
    return wrapper;
  }
  function dependencies(record, container) {
    const section = element('div', 'builder-dependencies'), scopeLabel = element('label', '', 'Look for predecessors in'), scope = element('select'), pickerLabel = element('label', '', 'Add dependency'), picker = element('select'), chips = element('div', 'dependency-chips');
    scope.setAttribute('aria-label', `Predecessor scope for new ${record.type}`); picker.setAttribute('aria-label', `Add predecessor for new ${record.type}`); scopeLabel.append(scope); pickerLabel.append(picker); section.append(scopeLabel, pickerLabel, chips); container.append(section);
    const error = element('span', 'field-error'); error.id = `builder-${record.id}-dependsOn-error`; picker.setAttribute('aria-describedby', error.id); section.append(error);
    controls.get(record.id).set('dependsOn', { input: picker, error, wrapper: section });
    const card = cards.get(record.id); Object.assign(card, { scope, picker, chips });
    scope.addEventListener('change', refresh);
    picker.addEventListener('change', () => { if (picker.value && !record.dependsOn.includes(picker.value)) record.dependsOn.push(picker.value); clearErrors(); refresh(); });
  }
  function makeCard(record, parent, remove) {
    const card = element('section', `builder-card builder-${record.type}`), heading = element('div', 'builder-card-heading'), title = element('h3'), fields = element('div', 'task-fields');
    card.dataset.builderItem = record.id; heading.append(title);
    if (remove) { const button = element('button', 'text-button', `Remove ${record.type}`); button.type = 'button'; button.addEventListener('click', remove); heading.append(button); }
    fields.append(field(record, 'title', 'Title', 'text', true));
    const assigned = element('div', 'full-field'), assignmentError = element('span', 'field-error');
    record.assignment ??= defaultAssignment(base.project.teams, project().tasks.find(t => t.id === record.parentId)?.assignment?.teamId);
    const picker = assignmentPicker(assigned, base.project.teams, record.assignment, value => { record.assignment = value; clearErrors(); });
    assignmentError.id = `${picker.control.id}-error`; picker.control.setAttribute('aria-describedby', assignmentError.id);
    assigned.append(assignmentError); controls.get(record.id).set('assignment', { input: picker.control, error: assignmentError, wrapper: assigned }); fields.append(assigned);
    const note = element('p', 'file-help');
    if (record.type === 'milestone') fields.append(field(record, 'reportingDate', 'Reporting date', 'date', true));
    else fields.append(field(record, 'start', 'Start', 'date', true), field(record, 'finish', 'Finish', 'date', true));
    const error = element('p', 'builder-section-error'); error.id = `builder-${record.id}-section-error`;
    card.tabIndex = -1; card.setAttribute('aria-describedby', error.id); card.append(heading, error, fields, note); parent.append(card); cards.set(record.id, { card, title, note, record, error }); dependencies(record, card); return card;
  }
  function dropCard(record) { cards.get(record.id)?.card.remove(); cards.delete(record.id); controls.delete(record.id); }
  function addTask() {
    if (!selectedId()) return;
    const task = { item: draftItem('task', selectedId()), children: [] }; tasks.push(task);
    const card = makeCard(task.item, $('builderTasks'), () => { for (const child of task.children) dropCard(child.item); dropCard(task.item); tasks.splice(tasks.indexOf(task), 1); clearErrors(); refresh(); });
    task.childArea = element('div', 'builder-subtasks'); const add = element('button', 'builder-add', '+ Add subtask'); add.type = 'button'; add.setAttribute('aria-label', 'Add subtask to this new task');
    add.addEventListener('click', () => {
      const child = { item: draftItem('subtask', task.item.id) }; task.children.push(child);
      makeCard(child.item, task.childArea, () => { dropCard(child.item); task.children.splice(task.children.indexOf(child), 1); clearErrors(); refresh(); });
      clearErrors(); refresh(); controls.get(child.item.id).get('title').input.focus();
    });
    card.append(task.childArea, add); clearErrors(); refresh(); controls.get(task.item.id).get('title').input.focus();
  }
  function refresh() {
    const shown = project(), byId = new Map(shown.tasks.map(item => [item.id, item])), goal = byId.get(selectedId());
    const isNew = selection.value === 'new'; $('builderNewMilestone').hidden = !isNew; $('builderMilestoneInfo').hidden = isNew || !goal;
    $('builderMilestoneInfo').textContent = goal ? `${goal.number} ${goal.title || 'New milestone'} · Reporting date: ${formatDate(goal.reportingDate)}` : '';
    $('builderAddTask').disabled = !selectedId();
    $('builderAccept').textContent = selection.value && !isNew && !tasks.length ? 'Done' : 'Add items';
    for (const [id, card] of cards) {
      const item = byId.get(id); if (!item) continue;
      card.title.textContent = `${item.type === 'milestone' ? 'New milestone' : item.type === 'task' ? 'Task' : 'Subtask'} ${item.type === 'milestone' ? '' : item.number}`.trim();
      const fieldSet = controls.get(id), summary = item.type === 'task' && item.isSummary;
      for (const key of ['start', 'finish']) {
        const field = fieldSet.get(key); if (!field) continue;
        field.wrapper.hidden = summary; setDateDisabled(field.input, summary); if (field.input.required === summary) field.input.required = !summary;
        setDateMaximum(field.input, goal?.reportingDate || '');
      }
      card.note.textContent = item.type === 'milestone' ? 'Tasks and subtasks are optional. Progress is updated in the register.' : summary ? `Dates calculate from subtasks: ${formatDate(item.start)} – ${formatDate(item.finish)}. Progress calculates from child work.` : `Start and finish must be on or before ${formatDate(goal?.reportingDate)}. Progress starts at 0%.`;
      const currentScope = card.scope.value, scopes = scopeChoices(shown, item);
      card.scope.replaceChildren(...scopes.map(option => new Option(option.label, option.id)));
      if (scopes.some(option => option.id === currentScope)) card.scope.value = currentScope;
      const allowed = card.scope.value ? descendantIds(shown.tasks, card.scope.value) : null;
      const choices = dependencyChoices(shown, item).filter(choice => (!allowed || allowed.has(choice.id)) && !card.record.dependsOn.includes(choice.id));
      card.picker.replaceChildren(new Option('Select a predecessor…', ''), ...choices.map(choice => new Option(`${choice.number} ${choice.title || `New ${choice.type}`}`, choice.id)));
      card.chips.replaceChildren();
      for (const predecessor of card.record.dependsOn) {
        const choice = byId.get(predecessor), chip = element('span', 'dependency-chip', choice ? `${choice.number} ${choice.title || `New ${choice.type}`}` : 'Missing predecessor'), button = element('button', '', '×'); button.type = 'button'; button.setAttribute('aria-label', 'Remove this predecessor');
        button.addEventListener('click', () => { card.record.dependsOn = card.record.dependsOn.filter(id => id !== predecessor); clearErrors(); refresh(); }); chip.append(button); card.chips.append(chip);
      }
    }
    // A hidden new-milestone draft must not constrain an existing selection.
    for (const { input } of controls.get(milestone.id)?.values() || []) setDateDisabled(input, !isNew);
  }
  function showErrors(errors, message) {
    clearErrors();
    const targets = builderFindingTargets(project(), errors), summary = $('builderErrorSummary');
    if (!targets.length) { $('builderError').textContent = message || 'The additions could not be saved. Try again or reopen Add Item.'; $('builderError').scrollIntoView({ block: 'center' }); return; }
    const heading = element('strong', '', `Correct ${targets.length === 1 ? 'this issue' : `these ${targets.length} issues`} before adding items. Nothing has been added.`), list = element('ul');
    const names = { title: 'Title', owner: 'Assigned to', assignment: 'Assigned to', start: 'Start', finish: 'Finish', reportingDate: 'Reporting date', dependsOn: 'Dependencies', parentId: 'Parent', id: 'Identifier', progress: 'Progress', type: 'Level' };
    let first;
    for (const target of targets) {
      const card = cards.get(target.itemId), field = controls.get(target.itemId)?.get(target.field); let control;
      if (field && !field.input.disabled && !field.input.closest('[hidden]')) {
        control = field.input; control.setCustomValidity(target.message); control.setAttribute('aria-invalid', 'true'); field.error.textContent += `${field.error.textContent ? '\n' : ''}${target.message}`;
      } else if (target.itemId === selectedId() || target.field === 'parentId') {
        control = selection; selection.setCustomValidity(target.message); selection.setAttribute('aria-invalid', 'true'); $('builderMilestoneError').textContent += `${$('builderMilestoneError').textContent ? '\n' : ''}${target.message}`;
        selection.closest('.builder-milestone-section').classList.add('builder-section-invalid');
      } else if (card && !card.card.closest('[hidden]')) {
        control = card.card; card.error.textContent += `${card.error.textContent ? '\n' : ''}${target.message}`;
      } else {
        control = selection; selection.setAttribute('aria-invalid', 'true'); $('builderMilestoneError').textContent += `${$('builderMilestoneError').textContent ? '\n' : ''}${target.message}`;
        selection.closest('.builder-milestone-section').classList.add('builder-section-invalid');
      }
      if (card && !card.card.closest('[hidden]')) card.card.classList.add('builder-section-invalid');
      const row = element('li'), link = element('button', 'builder-error-link', `${target.label} — ${names[target.field] || target.field}: ${target.message}`); link.type = 'button';
      link.addEventListener('click', () => { control.scrollIntoView({ block: 'center' }); control.focus({ preventScroll: true }); control.reportValidity?.(); }); row.append(link); list.append(row); first ??= control;
    }
    summary.append(heading, list); summary.hidden = false;
    if (first) { first.scrollIntoView({ block: 'center' }); first.focus({ preventScroll: true }); first.reportValidity?.(); }
  }
  selection.addEventListener('change', () => { clearErrors(); refresh(); });
  $('builderAddTask').addEventListener('click', addTask);
  $('builderCancel').addEventListener('click', () => { if (!pending) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (pending) return;
    clearErrors(); const additions = items(), errors = itemBatchErrors(base.project, additions);
    if (Object.keys(errors).length) { showErrors(errors, 'Correct the highlighted items before adding them.'); return; }
    if (!additions.length) { dialog.close(); onSaved(false); return; }
    if (getWorkspace()?.files.project !== base.files.project) { $('builderError').textContent = 'The active project changed. Close and reopen Add Item.'; return; }
    pending = true; const disabled = [...form.querySelectorAll('input,select,button')].map(input => [input, input.disabled]); for (const [input] of disabled) input.disabled = true;
    try { const result = await save(additions, base.revision); if (result?.workspace) { dialog.close(); onSaved(true); } }
    catch (error) { for (const [input, wasDisabled] of disabled) input.disabled = wasDisabled; showErrors(error.fields, error.message); }
    finally { pending = false; for (const [input, wasDisabled] of disabled) input.disabled = wasDisabled; }
  });
  return {
    open() {
      base = structuredClone(getWorkspace()); if (!base) return;
      tasks = []; controls = new Map(); cards = new Map(); milestone = draftItem('milestone');
      $('builderTasks').replaceChildren(); $('builderNewMilestone').replaceChildren(); $('builderError').textContent = '';
      const milestones = base.project.tasks.filter(item => item.type === 'milestone');
      selection.replaceChildren(new Option('Select a milestone…', ''), ...milestones.map(item => new Option(`${item.number} ${item.title}`, item.id)), new Option('+ Add new milestone', 'new'));
      selection.value = milestones.length ? '' : 'new'; makeCard(milestone, $('builderNewMilestone')); refresh(); dialog.showModal(); selection.focus();
      clearErrors();
    }
  };
}
