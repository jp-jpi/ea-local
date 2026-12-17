import { assignmentLabel } from './teams.mjs';
export const CALENDAR = 'Calendar days';
export const ITEM_TYPES = ['milestone', 'task', 'subtask'];
export function itemReference(item) {
  const level = { milestone: 'Milestone', task: 'Task', subtask: 'Subtask' }[item.type] || 'Item';
  return `(${level} ${item.number || '?'}) ${item.title || '(Untitled)'}`;
}
const DAY = 86400000;
export function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}
export function calendarDays(start, finish) {
  const a = dateValue(start), b = dateValue(finish);
  return a === null || b === null || b < a || b - a > DAY * 3660 ? null : (b - a) / DAY + 1;
}
export function ancestorIds(tasks, id) {
  const byId = new Map(tasks.map(t => [t.id, t])), found = new Set();
  let parent = byId.get(id)?.parentId;
  while (parent && !found.has(parent)) { found.add(parent); parent = byId.get(parent)?.parentId; }
  return found;
}
export function descendantIds(tasks, id) {
  const found = new Set(), queue = [id];
  while (queue.length) { const parent = queue.shift(); for (const t of tasks) if (t.parentId === parent && !found.has(t.id) && t.id !== id) { found.add(t.id); queue.push(t.id); } }
  return found;
}
export function milestoneFor(tasks, item) {
  const byId = new Map(tasks.map(t => [t.id, t])), seen = new Set();
  let current = item;
  while (current && !seen.has(current.id)) {
    if (current.type === 'milestone') return current;
    seen.add(current.id); current = byId.get(current.parentId);
  }
  return null;
}
export function migrateReportingDates(tasks) {
  return tasks.map(t => {
    if (t.type !== 'milestone') return structuredClone(t);
    const descendants = descendantIds(tasks, t.id);
    const dates = tasks.filter(x => x.id === t.id || descendants.has(x.id)).flatMap(x => [x.start, x.finish]).filter(x => dateValue(x) !== null);
    return { ...structuredClone(t), reportingDate: dates.sort().at(-1) || '', start: '', finish: '' };
  });
}
export function hierarchyProject(project) {
  const tasks = (project?.tasks ?? []).map(t => t && typeof t === 'object' && !Array.isArray(t) ? structuredClone(t) : {});
  if (project?.teams) for (const task of tasks) task.owner = assignmentLabel(project.teams, task.assignment);
  const children = new Map();
  for (const t of tasks) { const key = t.parentId || null; if (!children.has(key)) children.set(key, []); children.get(key).push(t); }
  const ordered = [], visited = new Set();
  function visit(t, number) {
    if (visited.has(t)) return;
    visited.add(t); t.number = number; t.depth = number.split('.').length - 1;
    t.childCount = (children.get(t.id) ?? []).filter(child => child !== t).length;
    t.isSummary = t.type === 'milestone' || t.childCount > 0;
    ordered.push(t);
    (children.get(t.id) ?? []).forEach((child, i) => visit(child, `${number}.${i + 1}`));
  }
  (children.get(null) ?? []).forEach((t, i) => visit(t, String(i + 1)));
  for (const t of tasks) if (!visited.has(t)) visit(t, '?');
  function leaves(t, seen = new Set()) {
    if (seen.has(t)) return [];
    const next = new Set(seen); next.add(t);
    const nested = (children.get(t.id) ?? []).filter(child => child !== t);
    return nested.length ? nested.flatMap(child => leaves(child, next)) : t.type === 'milestone' ? [] : [t];
  }
  for (const t of ordered) if (t.isSummary) {
    const work = leaves(t), dated = work.filter(x => calendarDays(x.start, x.finish) !== null);
    t.start = t.type === 'milestone' ? t.reportingDate || '' : dated.length ? dated.reduce((a, x) => x.start < a ? x.start : a, dated[0].start) : '';
    t.finish = t.type === 'milestone' ? t.reportingDate || '' : dated.length ? dated.reduce((a, x) => x.finish > a ? x.finish : a, dated[0].finish) : '';
    const valid = work.length && work.every(x => calendarDays(x.start, x.finish) && Number.isFinite(x.progress) && x.progress >= 0 && x.progress <= 1);
    const weight = valid ? work.reduce((sum, x) => sum + calendarDays(x.start, x.finish), 0) : 0;
    t.progress = weight ? work.reduce((sum, x) => sum + calendarDays(x.start, x.finish) * x.progress, 0) / weight : 0;
  }
  return { ...project, calendar: CALENDAR, tasks: ordered };
}
export function storedProject(project) {
  const shown = hierarchyProject(project);
  return { ...shown, tasks: shown.tasks.map(({ number, depth, childCount, isSummary, ...task }) => {
    if (task.type === 'milestone') { task.start = ''; task.finish = ''; } else delete task.reportingDate;
    return task;
  }) };
}
export function migrateFlatTasks(tasks) {
  let id = 'M-IMPORTED', suffix = 1;
  while (tasks.some(t => t.id === id)) id = `M-IMPORTED-${++suffix}`;
  return [{ id, title: 'Imported work', owner: '', type: 'milestone', parentId: null, start: '', finish: '', progress: 0, dependsOn: [] },
    ...tasks.map(t => ({ ...t, type: 'task', parentId: id }))];
}
export function dependencyChoices(project, candidate) {
  const tasks = hierarchyProject(project).tasks;
  const blocked = new Set([candidate.id, ...ancestorIds(tasks, candidate.id), ...descendantIds(tasks, candidate.id)]);
  if (candidate.parentId) { blocked.add(candidate.parentId); for (const id of ancestorIds(tasks, candidate.parentId)) blocked.add(id); }
  return tasks.filter(t => t.id && !blocked.has(t.id));
}
export function scopeChoices(project, candidate) {
  const tasks = hierarchyProject(project).tasks, byId = new Map(tasks.map(t => [t.id, t])), choices = [];
  let parent = byId.get(candidate.parentId), seen = new Set();
  while (parent && !seen.has(parent.id)) { seen.add(parent.id); choices.push({ id: parent.id, label: `${parent.number} ${parent.title}` }); parent = byId.get(parent.parentId); }
  choices.push({ id: '', label: 'Entire project' }); return choices;
}
