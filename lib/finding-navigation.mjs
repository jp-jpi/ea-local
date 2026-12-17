import { dateValue, descendantIds, hierarchyProject, milestoneFor, itemReference } from './hierarchy.mjs';

export const EDITOR_FIELDS = Object.freeze({ title: 'taskTitle', owner: 'taskAssignment', assignment: 'taskAssignment', type: 'taskType', parentId: 'taskParent', reportingDate: 'taskReportingDate', start: 'taskStart', finish: 'taskFinish', dependsOn: 'taskDependencyPicker' });

// Resolve to an editable source field, including findings on calculated summaries.
export function findingTarget(project, finding) {
  const tasks = hierarchyProject(project).tasks;
  const item = tasks.find(t => t.id === finding.taskId);
  if (finding.rule === 'EMPTY_PROJECT') return { view: 'add', level: 'milestone', parentId: null, field: 'title' };
  if (['TASK_ID', 'DUPLICATE_ID'].includes(finding.rule)) {
    const ids = item ? [item.id] : tasks.filter(t => !t.id || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(t.id)).map(t => t.id);
    return { view: 'register', itemIds: ids, field: 'id', message: 'Record IDs are stored in the CSV. Correct the IDs and matching parent/dependency links in the saved CSV, then use Refresh from disk.' };
  }
  if (!item) return { view: 'files', message: 'This finding has no matching item in the current register. Open or reload the project files and run the check again.' };
  if (finding.rule === 'EMPTY_MILESTONE') {
    if (dateValue(item.reportingDate) === null) return { view: 'editor', itemId: item.id, field: 'reportingDate', message: 'Set this milestone’s reporting date before adding its tasks.' };
    return { view: 'add', level: 'task', parentId: item.id, field: 'title' };
  }
  if (finding.rule === 'MILESTONE_DATE_REQUIRED') {
    const milestone = milestoneFor(tasks, item);
    if (milestone) return { view: 'editor', itemId: milestone.id, field: 'reportingDate' };
  }
  let field = finding.field === 'progress' || EDITOR_FIELDS[finding.field] ? finding.field : 'title';
  if (item.type === 'milestone' && field === 'parentId') field = 'type';
  if (item.isSummary && ['start', 'finish', 'progress'].includes(field)) {
    const nested = descendantIds(tasks, item.id);
    let leaves = tasks.filter(t => nested.has(t.id) && !t.isSummary);
    if (finding.rule === 'MILESTONE_DEADLINE') {
      const milestone = milestoneFor(tasks, item);
      leaves = leaves.filter(t => dateValue(t[field]) !== null && t[field] > milestone?.reportingDate);
    } else if (['start', 'finish'].includes(field)) leaves = leaves.filter(t => dateValue(t[field]) !== null);
    leaves.sort((a, b) => String(a[field]).localeCompare(String(b[field])) * (field === 'finish' ? -1 : 1));
    if (leaves.length) return field === 'progress' ? { view: 'register', itemIds: [leaves[0].id], field, message: `Progress is calculated for ${itemReference(item)}. Change the highlighted child progress in the register.` } : { view: 'editor', itemId: leaves[0].id, field, message: `This value is calculated for ${itemReference(item)}. Change the highlighted field in its child work.` };
    return { view: 'register', itemIds: [item.id], field, message: 'This summary is calculated from its children. Review the highlighted row and its child findings.' };
  }
  return field === 'progress' ? { view: 'register', itemIds: [item.id], field, message: 'Change progress directly in the highlighted register field.' } : { view: 'editor', itemId: item.id, field };
}

// Builder errors may describe calculated values or parent settings without an
// editable control on the reported item. Keep the message and locate its source.
export function builderFindingTargets(project, errors) {
  const shown = hierarchyProject(project), byId = new Map(shown.tasks.map(item => [item.id, item])), targets = [];
  for (const [id, fields] of Object.entries(errors || {})) {
    if (!fields || typeof fields !== 'object') continue;
    for (const [field, value] of Object.entries(fields)) {
      const item = byId.get(id); let itemId = id, sourceField = field, message = String(value);
      if (item && field === 'parentId') {
        const milestone = milestoneFor(shown.tasks, item);
        if (milestone && dateValue(milestone.reportingDate) === null) {
          itemId = milestone.id; sourceField = 'reportingDate';
          message += ` Set the reporting date for ${itemReference(milestone)} in the register, or select a milestone with a valid reporting date.`;
        }
      } else if (item?.isSummary && ['start', 'finish', 'progress'].includes(field)) {
        const source = findingTarget(shown, { taskId: id, field });
        itemId = source.itemId || source.itemIds?.[0] || id; sourceField = source.field || field;
        if (itemId !== id) message += ` This value is calculated for ${itemReference(item)}; correct the highlighted child field.`;
      }
      const source = byId.get(itemId);
      targets.push({ itemId, field: sourceField, message, label: source ? itemReference(source) : 'Added item' });
    }
  }
  return targets;
}
