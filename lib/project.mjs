import { assignmentError } from './teams.mjs';
import { dateValue, calendarDays, hierarchyProject, ancestorIds, descendantIds, milestoneFor, itemReference, ITEM_TYPES, CALENDAR } from './hierarchy.mjs';
import { formatDate } from './date-format.mjs';
export { dateValue } from './hierarchy.mjs';
export function workingDays(start, finish) {
  const a = dateValue(start), b = dateValue(finish); if (calendarDays(start, finish) === null) return null;
  let count = 0; for (let d = a; d <= b; d += 86400000) if (![0, 6].includes(new Date(d).getUTCDay())) count++; return count;
}
const baseline = {
  id: 'baseline', name: 'Prototype launch', version: 'sample-2', description: 'Synthetic milestone and task hierarchy. Dates are examples, not commitments.', calendar: CALENDAR,
  tasks: [
    { id: 'M-01', title: 'Ready for review', owner: 'Alex', type: 'milestone', parentId: null, reportingDate: '2026-12-22', start: '', finish: '', progress: 0, dependsOn: [] },
    { id: 'T-01', title: 'Confirm scope', owner: 'Alex', type: 'task', parentId: 'M-01', start: '2026-12-07', finish: '2026-12-08', progress: 1, dependsOn: [] },
    { id: 'T-02', title: 'Design the prototype', owner: 'Sam', type: 'task', parentId: 'M-01', start: '2026-12-09', finish: '2026-12-11', progress: .6, dependsOn: ['T-01'] },
    { id: 'T-03', title: 'Build the prototype', owner: 'Alex', type: 'task', parentId: 'M-01', start: '2026-12-14', finish: '2026-12-17', progress: .25, dependsOn: ['T-02'] },
    { id: 'T-04', title: 'Validate the result', owner: 'Jordan', type: 'task', parentId: 'M-01', start: '2026-12-18', finish: '2026-12-21', progress: 0, dependsOn: ['T-03'] },
    { id: 'T-05', title: 'Prepare the handoff', owner: 'Sam', type: 'task', parentId: 'M-01', start: '2026-12-22', finish: '2026-12-22', progress: 0, dependsOn: ['T-04'] }
  ]
};
const defective = structuredClone(baseline); defective.id = 'dependency-error';
defective.description = 'Synthetic hierarchy with a premature successor, unknown predecessor, and missing owner.';
defective.tasks[3].start = '2026-12-10'; defective.tasks[4].owner = ''; defective.tasks[5].dependsOn = ['T-04', 'T-99'];
const samples = [baseline, defective];
export function listSamples() { return samples.map(({ id, name, description }) => ({ id, name: id === 'baseline' ? name : `${name} · with defects`, description })); }
export function getSample(id) {
  const sample = samples.find(s => s.id === id); if (!sample) throw Object.assign(new Error('Choose one of the bundled samples.'), { status: 400 });
  return hierarchyProject(structuredClone(sample));
}

function completionChecks(records, byId) {
  const children = new Map(), complete = new Map(), memo = new Map();
  for (const item of records) { if (!children.has(item.parentId)) children.set(item.parentId, []); children.get(item.parentId).push(item.id); }
  function isComplete(id, visiting = new Set()) {
    if (complete.has(id)) return complete.get(id);
    if (visiting.has(id)) return false;
    const item = byId.get(id), next = new Set(visiting); next.add(id);
    const result = item?.progress === 1 && (!item.isSummary || Boolean(children.get(id)?.length) && children.get(id).every(child => isComplete(child, next)));
    complete.set(id, result); return result;
  }
  function blockers(id, visiting = new Set()) {
    if (visiting.has(id)) return new Map([[`cycle:${id}`, { id, kind: 'cycle' }]]);
    if (memo.has(id)) return memo.get(id);
    const item = byId.get(id), found = new Map(), next = new Set(visiting); next.add(id);
    const owners = [item, ...[...ancestorIds(records, id)].map(parent => byId.get(parent))];
    const required = new Set(owners.flatMap(owner => Array.isArray(owner?.dependsOn) ? owner.dependsOn : []));
    if (item?.isSummary) for (const child of children.get(id) || []) required.add(child);
    for (const dependency of required) {
      if (!byId.has(dependency)) { found.set(`missing:${dependency}`, { id: dependency, kind: 'missing' }); continue; }
      if (!isComplete(dependency)) found.set(`unfinished:${dependency}`, { id: dependency, kind: 'unfinished' });
      for (const [key, value] of blockers(dependency, next)) found.set(key, value);
    }
    memo.set(id, found); return found;
  }
  return id => [...blockers(id).values()].map(blocker => {
    const item = byId.get(blocker.id), label = item ? itemReference(item) : blocker.id;
    return blocker.kind === 'cycle' ? `${label} (dependency cycle)` : blocker.kind === 'missing' ? `${label} (missing predecessor)` : `${label} (${item?.isSummary ? 'child work incomplete' : Number.isFinite(item?.progress) ? `${Number((item.progress * 100).toFixed(6))}% complete` : 'progress unknown'})`;
  });
}

export function validateProject(project) {
  const findings = [], add = (severity, rule, taskId, message, field) => findings.push({ severity, rule, taskId, message, ...(field ? { field } : {}) });
  if (!project || !Array.isArray(project.tasks)) return { status: 'FAIL', findings: [{ severity: 'error', rule: 'REGISTER', taskId: null, message: 'The project must contain a task register.' }], taskCount: 0, errors: 1, warnings: 0, completion: null, chart: null };
  const shown = hierarchyProject(project), records = shown.tasks, ids = new Map();
  for (const t of records) {
    const id = t.id || '(missing ID)';
    if (typeof t.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(t.id)) add('error', 'TASK_ID', id, 'The record identifier is invalid.', 'id');
    else if (ids.has(t.id)) add('error', 'DUPLICATE_ID', id, 'The record identifier is already in use.', 'id');
    else ids.set(t.id, t);
    if (typeof t.title !== 'string' || !t.title.trim()) add('error', 'TITLE', id, 'Enter a title.', 'title');
    if (!ITEM_TYPES.includes(t.type)) add('error', 'TYPE', id, 'Choose milestone, task, or subtask.', 'type');
    if (t.type === 'milestone' && t.parentId) add('error', 'PARENT', id, 'A milestone belongs directly to the project.', 'parentId');
    if (t.type === 'milestone' && dateValue(t.reportingDate) === null) add('error', 'REPORTING_DATE', id, 'Enter a valid milestone reporting date.', 'reportingDate');
    if (project.teams) { const message = assignmentError(project.teams, t.assignment); if (message) add('error', 'ASSIGNMENT', id, message, 'assignment'); }
    else if (typeof t.owner !== 'string' || !t.owner.trim()) add('warning', 'OWNER', id, 'An owner has not been assigned.', 'owner');
    if (!t.isSummary) {
      if (dateValue(t.start) === null) add('error', 'DATE', id, 'Enter a valid start date.', 'start');
      if (dateValue(t.finish) === null) add('error', 'DATE', id, 'Enter a valid finish date.', 'finish');
      if (dateValue(t.start) !== null && dateValue(t.finish) !== null) {
        if (t.finish < t.start) add('error', 'DATE_ORDER', id, 'Finish must be on or after start.', 'finish');
        else if (calendarDays(t.start, t.finish) === null) add('error', 'DATE_RANGE', id, 'The supported date range is ten years.', 'finish');
      }
      if (typeof t.progress !== 'number' || !Number.isFinite(t.progress) || t.progress < 0 || t.progress > 1) add('error', 'PROGRESS', id, 'Enter progress between 0% and 100%.', 'progress');
    } else if (!t.childCount) add('warning', 'EMPTY_MILESTONE', id, 'Add tasks to this milestone.', 'parentId');
    if (!Array.isArray(t.dependsOn) || t.dependsOn.some(x => typeof x !== 'string')) add('error', 'DEPENDENCY_LIST', id, 'Select valid dependencies.', 'dependsOn');
  }
  const completionBlockers = completionChecks(records, ids);
  for (const t of records) {
    const parent = ids.get(t.parentId);
    if (t.type === 'task' && parent?.type !== 'milestone') add('error', 'PARENT', t.id, 'Choose the milestone containing this task.', 'parentId');
    if (t.type === 'subtask' && parent?.type !== 'task') add('error', 'PARENT', t.id, 'Choose the task containing this subtask.', 'parentId');
    if (['task', 'subtask'].includes(t.type)) {
      const milestone = milestoneFor(records, t);
      if (milestone && dateValue(milestone.reportingDate) === null) add('error', 'MILESTONE_DATE_REQUIRED', t.id, 'Set the milestone’s reporting date before adding or editing its work.', 'parentId');
      if (milestone && dateValue(milestone.reportingDate) !== null) for (const field of ['start', 'finish']) {
        if (dateValue(t[field]) !== null && t[field] > milestone.reportingDate) add('error', 'MILESTONE_DEADLINE', t.id, `${field === 'start' ? 'Start' : 'Finish'} must be on or before the reporting date ${formatDate(milestone.reportingDate)} for ${itemReference(milestone)}.`, field);
      }
    }
    const relatives = new Set([...ancestorIds(records, t.id), ...descendantIds(records, t.id)]);
    for (const id of Array.isArray(t.dependsOn) ? t.dependsOn : []) {
      const predecessor = ids.get(id);
      if (!predecessor) add('error', 'MISSING_DEPENDENCY', t.id, 'A selected predecessor no longer exists. Remove it or select another item.', 'dependsOn');
      else if (id === t.id) add('error', 'SELF_DEPENDENCY', t.id, 'An item cannot depend on itself.', 'dependsOn');
      else if (relatives.has(id)) add('error', 'HIERARCHY_DEPENDENCY', t.id, 'Choose a predecessor outside this item’s own parent and children.', 'dependsOn');
      else if (dateValue(predecessor.finish) !== null && dateValue(t.start) !== null && t.start < predecessor.finish) add('error', 'FS_DEPENDENCY', t.id, `Start must be on or after ${formatDate(predecessor.finish)}, when ${itemReference(predecessor)} finishes.`, t.type === 'milestone' ? 'reportingDate' : 'start');
    }
    if (t.progress === 1) {
      const blocked = completionBlockers(t.id);
      if (blocked.length) add('error', 'COMPLETION_DEPENDENCY', t.id, `Complete these prerequisites before marking ${itemReference(t)} complete: ${blocked.slice(0, 5).join('; ')}${blocked.length > 5 ? `; and ${blocked.length - 5} more` : ''}.`, 'progress');
    }
  }
  // Container completion also depends on its children, so cross-level cycles are detected.
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) { add('error', 'DEPENDENCY_CYCLE', id, 'These dependencies form a cycle. Choose a different predecessor.', 'dependsOn'); return; }
    if (visited.has(id)) return;
    visiting.add(id); const t = ids.get(id);
    for (const next of [...(Array.isArray(t?.dependsOn) ? t.dependsOn : []), ...records.filter(x => x.parentId === id).map(x => x.id)]) if (ids.has(next)) visit(next);
    visiting.delete(id); visited.add(id);
  }
  for (const id of ids.keys()) visit(id);
  if (!records.length) add('warning', 'EMPTY_PROJECT', null, 'Add a milestone, then add the tasks needed to achieve it.');
  const leaves = records.filter(t => !t.isSummary && ['task', 'subtask'].includes(t.type));
  const valid = leaves.length && leaves.every(t => calendarDays(t.start, t.finish) && Number.isFinite(t.progress) && t.progress >= 0 && t.progress <= 1);
  const weight = valid ? leaves.reduce((sum, t) => sum + calendarDays(t.start, t.finish), 0) : 0;
  const dated = records.filter(t => calendarDays(t.start, t.finish));
  const start = dated.length ? dated.reduce((a, t) => t.start < a ? t.start : a, dated[0].start) : null;
  const finish = dated.length ? dated.reduce((a, t) => t.finish > a ? t.finish : a, dated[0].finish) : null;
  const errors = findings.filter(f => f.severity === 'error').length, warnings = findings.filter(f => f.severity === 'warning').length;
  return { projectId: project.id, name: project.name, sourceVersion: project.version, status: errors ? 'FAIL' : warnings ? 'REVIEW' : 'PASS', taskCount: records.length, errors, warnings,
    completion: weight ? leaves.reduce((sum, t) => sum + calendarDays(t.start, t.finish) * t.progress, 0) / weight : null,
    completionBasis: 'Calendar-day weighted progress of leaf tasks and subtasks. Task summary dates and container progress roll up from children. Milestone reporting dates are fixed. Reported progress is not verified completion evidence.',
    findings, chart: start && finish ? { start, finish, calendar: CALENDAR, tasks: records } : null,
    limitations: ['All calendar dates are allowed.', 'Finish-to-start dependencies with zero lag only.', 'No resource-capacity, critical-path, baseline, closure-evidence, or EA workbook-format certification.'] };
}
export function taskChangeErrors(project, candidate, mode) {
  const tasks = project.tasks.map(t => structuredClone(t));
  const index = mode === 'update' ? tasks.findIndex(t => t.id === candidate.id) : -1;
  if (index >= 0) tasks[index] = candidate; else tasks.push(candidate);
  const prior = new Set(validateProject(project).findings.filter(f => f.severity === 'error').map(f => `${f.rule}|${f.taskId}|${f.field}`));
  const children = candidate.type === 'milestone' ? descendantIds(tasks, candidate.id) : new Set();
  const relevant = validateProject({ ...project, tasks }).findings.filter(f => f.severity === 'error' && (f.taskId === candidate.id || !prior.has(`${f.rule}|${f.taskId}|${f.field}`) || children.has(f.taskId) && ['MILESTONE_DEADLINE', 'MILESTONE_DATE_REQUIRED'].includes(f.rule)));
  const fields = {};
  for (const finding of relevant) {
    const field = candidate.type === 'milestone' && finding.taskId !== candidate.id && ['MILESTONE_DEADLINE', 'MILESTONE_DATE_REQUIRED'].includes(finding.rule) ? 'reportingDate' : finding.field || 'dependsOn';
    if (!fields[field]) {
      const dependent = hierarchyProject({ ...project, tasks }).tasks.find(item => item.id === finding.taskId);
      fields[field] = finding.taskId === candidate.id ? finding.message : finding.rule === 'COMPLETION_DEPENDENCY' ? `Reopen ${dependent ? itemReference(dependent) : 'the completed dependent'} before making this change. ${finding.message}` : `This change affects another item: ${finding.message}`;
    }
  }
  return fields;
}
export function runProjectTool(id) { return validateProject(getSample(id)); }

export function itemBatchErrors(project, items) {
  const prior = new Set(validateProject(project).findings.filter(f => f.severity === 'error').map(f => `${f.rule}|${f.taskId}|${f.field}`));
  const ids = new Set(items.map(item => item.id)), fields = Object.create(null);
  for (const finding of validateProject({ ...project, tasks: [...project.tasks, ...items] }).findings) {
    if (finding.severity !== 'error' || !ids.has(finding.taskId) && prior.has(`${finding.rule}|${finding.taskId}|${finding.field}`)) continue;
    const id = ids.has(finding.taskId) ? finding.taskId : items[0]?.id;
    if (!id) continue;
    const field = ids.has(finding.taskId) ? finding.field || 'dependsOn' : 'dependsOn';
    (fields[id] ??= {})[field] ??= ids.has(finding.taskId) ? finding.message : `This addition affects another item: ${finding.message}`;
  }
  return fields;
}
