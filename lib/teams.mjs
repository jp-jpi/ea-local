const uuid = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const nameKey = value => value.trim().toLocaleLowerCase('en-US');
export function teamErrors(teams) {
  const errors = [];
  if (!Array.isArray(teams) || !teams.length || teams.length > 20) return [{ path: 'teams', message: 'Create between 1 and 20 project teams.' }];
  const ids = new Set(), names = new Set();
  for (const [i, team] of teams.entries()) {
    if (!team || !uuid(team.id) || ids.has(team.id)) { errors.push({ path: `teams.${i}.name`, message: 'This team needs a unique identifier. Reopen team setup.' }); continue; }
    ids.add(team.id);
    if (typeof team.name !== 'string' || !team.name.trim() || team.name.length > 80) errors.push({ path: `teams.${i}.name`, message: 'Enter a team name of up to 80 characters.' });
    else if (names.has(nameKey(team.name))) errors.push({ path: `teams.${i}.name`, message: 'Use a different name for each team.' });
    else names.add(nameKey(team.name));
    if (!Array.isArray(team.members) || team.members.length > 100) { errors.push({ path: `teams.${i}.name`, message: 'A team supports up to 100 members.' }); continue; }
    const members = new Set();
    for (const [j, member] of team.members.entries()) {
      const key = `teams.${i}.members.${j}.name`;
      if (!member || !uuid(member.id) || ids.has(member.id)) { errors.push({ path: key, message: 'This member needs a unique identifier. Reopen team setup.' }); continue; }
      ids.add(member.id);
      if (typeof member.name !== 'string' || !member.name.trim() || member.name.length > 150) errors.push({ path: key, message: 'Enter a member name of up to 150 characters.' });
      else if (members.has(nameKey(member.name))) errors.push({ path: key, message: 'This name is already in this team.' });
      else members.add(nameKey(member.name));
    }
  }
  return errors;
}
export function cleanTeams(teams) {
  const errors = teamErrors(teams); if (errors.length) throw new Error(errors[0].message);
  return teams.map(t => ({ id: t.id, name: t.name.trim(), members: t.members.map(m => ({ id: m.id, name: m.name.trim() })) }));
}
export const defaultAssignment = (teams, teamId) => ({ teamId: teams?.some(t => t.id === teamId) ? teamId : teams?.[0]?.id || '', mode: 'team', memberIds: [] });
export function assignmentError(teams, assignment) {
  if (!assignment || typeof assignment !== 'object' || Array.isArray(assignment)) return 'Assign this item to a team or its members.';
  const team = teams?.find(t => t.id === assignment.teamId);
  if (!team) return 'Select an existing project team.';
  if (!['team', 'members'].includes(assignment.mode) || !Array.isArray(assignment.memberIds) || assignment.memberIds.length > 100 || new Set(assignment.memberIds).size !== assignment.memberIds.length) return 'Select the whole team or a valid set of members.';
  if (assignment.mode === 'team' && assignment.memberIds.length) return 'A whole-team assignment must not contain a fixed member list.';
  if (assignment.mode === 'members' && !assignment.memberIds.length) return 'Select at least one member, or assign the whole team.';
  if (assignment.memberIds.some(id => !team.members.some(m => m.id === id))) return 'A selected member is no longer in this team. Update the assignment.';
  return null;
}
export function cleanAssignment(teams, assignment) {
  const error = assignmentError(teams, assignment); if (error) throw new Error(error);
  return { teamId: assignment.teamId, mode: assignment.mode, memberIds: [...assignment.memberIds] };
}
export function assignmentLabel(teams, assignment) {
  if (assignmentError(teams, assignment)) return 'Assignment needs attention';
  const team = teams.find(t => t.id === assignment.teamId);
  return assignment.mode === 'team' ? `${team.name} (whole team)` : `${team.name}: ${team.members.filter(m => assignment.memberIds.includes(m.id)).map(m => m.name).join(', ')}`;
}
export function teamSetup(project, makeId = () => crypto.randomUUID()) {
  if (project.teams) return structuredClone(project.teams);
  const names = [...new Map(project.tasks.map(t => t.owner?.trim()).filter(Boolean).map(name => [nameKey(name), name])).values()];
  return [{ id: makeId(), name: 'Project team', members: names.map(name => ({ id: makeId(), name })) }];
}
export function assignmentsForSetup(project, teams) {
  return project.tasks.map(t => {
    if (project.teams) { const error = assignmentError(teams, t.assignment); if (error) throw new Error(`Reassign “${t.title}” before changing this roster. ${error}`); return { ...t, assignment: cleanAssignment(teams, t.assignment) }; }
    const matches = teams.flatMap(team => team.members.filter(m => nameKey(m.name) === nameKey(t.owner || '')).map(m => ({ teamId: team.id, mode: 'members', memberIds: [m.id] })));
    if (t.owner?.trim() && matches.length !== 1) throw new Error(`Keep the existing owner “${t.owner}” as a member when setting up teams for “${t.title}”. Assign it differently after setup.`);
    return { ...t, assignment: matches[0] || defaultAssignment(teams) };
  });
}
export function assignmentFromOwner(teams, owner) {
  const matches = [];
  for (const team of teams) {
    if (nameKey(team.name) === nameKey(owner)) matches.push(defaultAssignment(teams, team.id));
    for (const member of team.members) if (nameKey(member.name) === nameKey(owner)) matches.push({ teamId: team.id, mode: 'members', memberIds: [member.id] });
  }
  if (matches.length !== 1) throw new Error('Select a team or existing members. Use Teams to add a missing member; use IDs when names are ambiguous.');
  return matches[0];
}
