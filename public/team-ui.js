import { teamErrors, teamSetup, defaultAssignment, assignmentError } from '/teams.mjs';
const node = (tag, text, className) => { const e = document.createElement(tag); if (text) e.textContent = text; if (className) e.className = className; return e; };
const button = (text, action) => { const e = node('button', text, 'text-button'); e.type = 'button'; e.addEventListener('click', action); return e; };
export function rosterEditor(host, initial) {
  let teams = structuredClone(initial), fields = new Map(), disabled = false;
  function clear() { for (const input of fields.values()) { input.setCustomValidity(''); input.removeAttribute('aria-invalid'); } }
  function render() {
    fields = new Map(); host.replaceChildren();
    teams.forEach((team, i) => {
      const card = node('section', null, 'team-card'), heading = node('div', null, 'team-heading'), label = node('label', 'Team name'), input = node('input');
      input.value = team.name; input.required = true; input.maxLength = 80; input.setAttribute('aria-label', `Team ${i + 1} name`); input.addEventListener('input', () => { team.name = input.value; clear(); }); label.append(input); fields.set(`teams.${i}.name`, input);
      heading.append(label, button('Remove team', () => { teams.splice(i, 1); render(); })); card.append(heading);
      const list = node('div', null, 'team-member-list');
      team.members.forEach((member, j) => {
        const row = node('div', null, 'team-member-row'), memberLabel = node('label', 'Member name'), name = node('input');
        name.value = member.name; name.required = true; name.maxLength = 150; name.setAttribute('aria-label', `Member ${j + 1} name in team ${i + 1}`); name.addEventListener('input', () => { member.name = name.value; clear(); }); memberLabel.append(name); fields.set(`teams.${i}.members.${j}.name`, name);
        row.append(memberLabel, button('Remove member', () => { team.members.splice(j, 1); render(); })); list.append(row);
      });
      card.append(list, button('+ Add member', () => { team.members.push({ id: crypto.randomUUID(), name: '' }); render(); fields.get(`teams.${i}.members.${team.members.length - 1}.name`).focus(); }));
      if (!team.members.length) card.append(node('p', 'Members can be added later. Items can be assigned to this whole team now.', 'file-help'));
      host.append(card);
    });
    host.append(button('+ Add team', () => { teams.push({ id: crypto.randomUUID(), name: '', members: [] }); render(); fields.get(`teams.${teams.length - 1}.name`).focus(); })); setDisabled(disabled);
  }
  function setDisabled(value) { disabled = value; for (const e of host.querySelectorAll('input,button')) e.disabled = value; }
  function validate() {
    clear(); const errors = teamErrors(teams); let first;
    for (const error of errors) { const input = fields.get(error.path) || fields.values().next().value; if (input) { input.setCustomValidity(error.message); input.setAttribute('aria-invalid', 'true'); first ??= input; } }
    if (first) { first.scrollIntoView({ block: 'center' }); first.focus(); first.reportValidity(); }
    return errors.length ? errors[0].message : null;
  }
  render(); return { value: () => structuredClone(teams), validate, setDisabled };
}
export function assignmentPicker(host, teams, value, onChange, { id = `assignment-${crypto.randomUUID()}` } = {}) {
  let selected = value ? { teamId: value.teamId || '', mode: value.mode === 'members' ? 'members' : 'team', memberIds: Array.isArray(value.memberIds) ? [...value.memberIds] : [] } : defaultAssignment(teams);
  const box = node('fieldset', null, 'assignment-picker'), legend = node('legend', 'Assigned to'), teamLabel = node('label', 'Team'), team = node('select'), modeLabel = node('label', 'Assignment'), mode = node('select'), members = node('div', null, 'assignment-members'), hint = node('p', null, 'file-help');
  team.id = id; team.required = true; team.setAttribute('aria-label', 'Assigned team'); team.replaceChildren(new Option('Select a team…', ''), ...teams.map(t => new Option(t.name, t.id)));
  mode.setAttribute('aria-label', 'Assign whole team or members'); mode.replaceChildren(new Option('Whole team', 'team'), new Option('Selected members', 'members')); teamLabel.append(team); modeLabel.append(mode);
  box.append(legend, teamLabel, modeLabel, members, hint); host.replaceChildren(box);
  function refresh() {
    team.value = selected.teamId || ''; mode.value = selected.mode || 'team'; members.replaceChildren(); members.hidden = mode.value !== 'members';
    const roster = teams.find(t => t.id === team.value);
    for (const person of roster?.members || []) {
      const label = node('label', null, 'assignment-checkbox'), input = node('input'); input.type = 'checkbox'; input.checked = selected.memberIds?.includes(person.id); input.setAttribute('aria-label', `Assign ${person.name}`);
      input.addEventListener('change', () => { selected.memberIds = input.checked ? [...selected.memberIds, person.id] : selected.memberIds.filter(id => id !== person.id); changed(); }); label.append(input, document.createTextNode(person.name)); members.append(label);
    }
    hint.textContent = mode.value === 'team' ? 'Includes current members and members added to this team later.' : roster?.members.length ? 'Select one person or several members of this team.' : 'This team has no members yet. Choose Whole team, or add members through Teams.';
    team.setCustomValidity(''); team.removeAttribute('aria-invalid');
  }
  function changed() { team.setCustomValidity(''); team.removeAttribute('aria-invalid'); onChange(structuredClone(selected)); }
  team.addEventListener('change', () => { selected = defaultAssignment(teams, team.value); selected.teamId = team.value; refresh(); changed(); });
  mode.addEventListener('change', () => { selected.mode = mode.value; selected.memberIds = []; refresh(); changed(); });
  refresh();
  return { control: team, root: box, value: () => structuredClone(selected), validate: () => assignmentError(teams, selected) };
}
export function createTeams({ getWorkspace, getBusy, runAction, onReady }) {
  const $ = id => document.getElementById(id); let editor, file, revision, afterSave;
  function open(callback) {
    if (getBusy() || !getWorkspace()) return;
    const state = getWorkspace(); file = state.files.project; revision = state.revision; afterSave = callback;
    $('teamsProject').textContent = `Project: ${state.project.name}`;
    $('teamsHelp').textContent = state.project.teams ? 'Add or rename teams and members. Assignments use stable IDs. Reassign an item before removing its selected member or team.' : 'Existing Owner names are included as members. Save setup to preserve those assignments; items without an owner will belong to the whole project team.';
    $('teamsError').textContent = ''; editor = rosterEditor($('teamsRoster'), teamSetup(state.project)); $('teamsDialog').showModal();
  }
  $('manageTeams').addEventListener('click', () => open()); $('teamsCancel').addEventListener('click', () => $('teamsDialog').close());
  $('teamsDialog').addEventListener('cancel', e => { if (getBusy()) e.preventDefault(); });
  $('teamsForm').addEventListener('submit', async e => {
    e.preventDefault(); if (getBusy()) return; const error = editor.validate(); if (error) { $('teamsError').textContent = error; return; }
    if (getWorkspace()?.files.project !== file) { $('teamsError').textContent = 'The project changed. Reopen Teams.'; return; }
    editor.setDisabled(true);
    try { const r = await runAction('teams', { expectedRevision: revision, teams: editor.value() }, { message: 'Project teams and assignments saved automatically.' }); if (r?.workspace) { $('teamsDialog').close(); afterSave?.(); onReady?.(); } }
    catch (error) { $('teamsError').textContent = error.message; }
    finally { editor.setDisabled(false); }
  });
  return { open, ready(callback) { if (!getWorkspace()?.project.teams) { open(callback); return false; } return true; } };
}
