const DAY = 86_400_000;

export function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}

function workday(ms) { return ![0, 6].includes(new Date(ms).getUTCDay()); }
export function workingDays(start, finish) {
  const a = dateValue(start), b = dateValue(finish);
  if (a === null || b === null || b < a || b - a > DAY * 3660) return null;
  let result = 0;
  for (let d = a; d <= b; d += DAY) if (workday(d)) result++;
  return result;
}

const baseline = {
  id: 'baseline', name: 'Prototype launch', version: 'sample-1',
  description: 'A synthetic six-task project. These dates are examples, not commitments.',
  calendar: 'Monday–Friday; no holidays',
  tasks: [
    { id: 'T-01', title: 'Confirm scope', owner: 'Alex', type: 'task', start: '2026-12-07', finish: '2026-12-08', progress: 1, dependsOn: [] },
    { id: 'T-02', title: 'Design the prototype', owner: 'Sam', type: 'task', start: '2026-12-09', finish: '2026-12-11', progress: 0.6, dependsOn: ['T-01'] },
    { id: 'T-03', title: 'Build the prototype', owner: 'Alex', type: 'task', start: '2026-12-14', finish: '2026-12-17', progress: 0.25, dependsOn: ['T-02'] },
    { id: 'T-04', title: 'Validate the result', owner: 'Jordan', type: 'task', start: '2026-12-18', finish: '2026-12-21', progress: 0, dependsOn: ['T-03'] },
    { id: 'T-05', title: 'Prepare the handoff', owner: 'Sam', type: 'task', start: '2026-12-22', finish: '2026-12-22', progress: 0, dependsOn: ['T-04'] },
    { id: 'M-01', title: 'Ready for review', owner: 'Alex', type: 'milestone', start: '2026-12-23', finish: '2026-12-23', progress: 0, dependsOn: ['T-05'] }
  ]
};
const defective = structuredClone(baseline);
defective.id = 'dependency-error';
defective.description = 'A deliberately defective copy with a missing owner, a premature successor, and an unknown dependency.';
defective.tasks[2].start = '2026-12-10';
defective.tasks[3].owner = '';
defective.tasks[4].dependsOn = ['T-04', 'T-99'];
const samples = [baseline, defective];

export function listSamples() {
  return samples.map(({ id, name, description }) => ({ id, name: id === 'baseline' ? name : `${name} · with defects`, description }));
}
export function getSample(id) {
  const sample = samples.find(item => item.id === id);
  if (!sample) throw Object.assign(new Error('Choose one of the bundled samples.'), { status: 400 });
  return structuredClone(sample);
}

export function validateProject(project) {
  const findings = [];
  const add = (severity, rule, taskId, message) => findings.push({ severity, rule, taskId, message });
  if (!project || !Array.isArray(project.tasks) || !project.tasks.length) {
    add('error', 'REGISTER', null, 'The register must contain at least one task.');
    return { status: 'FAIL', findings, taskCount: 0, errors: 1, warnings: 0, completion: null, chart: null };
  }
  const records = project.tasks.map(task => task && typeof task === 'object' && !Array.isArray(task) ? task : {});
  const ids = new Map();
  for (const task of records) {
    const id = typeof task.id === 'string' && task.id.trim() ? task.id : '(missing ID)';
    if (id === '(missing ID)') add('error', 'TASK_ID', null, 'A task is missing its stable ID.');
    else if (ids.has(id)) add('error', 'DUPLICATE_ID', id, 'Task IDs must be unique.');
    else ids.set(id, task);
    if (typeof task.title !== 'string' || !task.title.trim()) add('error', 'TITLE', id, 'A task title is required.');
    if (typeof task.owner !== 'string' || !task.owner.trim()) add('warning', 'OWNER', id, 'Assign an owner before operational use.');
    if (!['task', 'milestone'].includes(task.type)) add('error', 'TYPE', id, 'Type must be task or milestone.');
    if (typeof task.progress !== 'number' || !Number.isFinite(task.progress) || task.progress < 0 || task.progress > 1) add('error', 'PROGRESS', id, 'Progress must be a number from 0 to 1.');
    const a = dateValue(task.start), b = dateValue(task.finish);
    if (a === null || b === null) add('error', 'DATE', id, 'Start and finish must be real dates in YYYY-MM-DD format.');
    else {
      if (b < a) add('error', 'DATE_ORDER', id, 'Finish precedes start.');
      if (b - a > 3660 * DAY) add('error', 'DATE_RANGE', id, 'This prototype supports task spans up to ten years.');
      if (task.type === 'milestone' && a !== b) add('error', 'MILESTONE', id, 'A milestone must start and finish on the same date.');
      if (!workday(a) || !workday(b)) add('warning', 'WORKDAY', id, 'A boundary falls outside the sample Monday–Friday calendar.');
    }
    if (!Array.isArray(task.dependsOn) || task.dependsOn.some(x => typeof x !== 'string')) add('error', 'DEPENDENCY_LIST', id, 'Dependencies must be an array of task IDs.');
  }
  for (const task of records) {
    if (!Array.isArray(task.dependsOn)) continue;
    for (const id of task.dependsOn) {
      const predecessor = ids.get(id);
      if (!predecessor) add('error', 'MISSING_DEPENDENCY', task.id, `Dependency ${id} does not exist.`);
      else if (id === task.id) add('error', 'SELF_DEPENDENCY', task.id, 'A task cannot depend on itself.');
      else {
        const finish = dateValue(predecessor.finish), start = dateValue(task.start);
        if (finish !== null && start !== null && start <= finish) add('error', 'FS_DEPENDENCY', task.id, `Starts before finish-to-start predecessor ${id} has finished. A successor must start on a later working day.`);
      }
    }
  }
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) { add('error', 'DEPENDENCY_CYCLE', id, 'Dependency cycle detected.'); return; }
    if (visited.has(id)) return;
    visiting.add(id);
    const dependencies = ids.get(id)?.dependsOn;
    for (const parent of Array.isArray(dependencies) ? dependencies : []) if (ids.has(parent)) visit(parent);
    visiting.delete(id); visited.add(id);
  }
  for (const id of ids.keys()) visit(id);
  const tasks = records.map(task => ({ ...structuredClone(task), workingDays: task.type === 'milestone' ? 0 : workingDays(task.start, task.finish) }));
  const dated = tasks.filter(t => dateValue(t.start) !== null && dateValue(t.finish) !== null && t.finish >= t.start);
  const start = dated.length ? dated.reduce((a, t) => t.start < a ? t.start : a, dated[0].start) : null;
  const finish = dated.length ? dated.reduce((a, t) => t.finish > a ? t.finish : a, dated[0].finish) : null;
  const errors = findings.filter(x => x.severity === 'error').length;
  const warnings = findings.filter(x => x.severity === 'warning').length;
  const work = tasks.filter(t => t.type === 'task');
  const validProgress = work.every(t => typeof t.progress === 'number' && t.progress >= 0 && t.progress <= 1);
  const total = work.reduce((sum, t) => sum + (t.workingDays ?? 0), 0);
  return {
    projectId: project.id, name: project.name, sourceVersion: project.version,
    status: errors ? 'FAIL' : warnings ? 'REVIEW' : 'PASS', taskCount: tasks.length, errors, warnings,
    completion: validProgress && total > 0 ? work.reduce((sum, t) => sum + (t.workingDays ?? 0) * t.progress, 0) / total : null,
    completionBasis: 'Planned working-day weighted progress; excludes milestones. Reported progress is not verified completion evidence.',
    findings,
    chart: start && finish ? { start, finish, calendar: project.calendar, tasks } : null,
    limitations: ['Synthetic sample only; source is never modified.', 'Finish-to-start dependencies with zero lag only.', 'No resource-capacity, critical-path, holiday, baseline, closure-evidence, or EA workbook-format certification.']
  };
}

export function runProjectTool(sampleId) { return validateProject(getSample(sampleId)); }
export const projectTools = [{
  type: 'namespace', name: 'project', description: 'Read-only project inspection tools.',
  tools: [{ type: 'function', name: 'validate_sample_project',
    description: 'Read and validate the currently selected bundled task register. Returns findings, task progress, dependencies, and Gantt data. Does not modify anything. Use for any project-specific question or request for a Gantt view.',
    strict: true, parameters: { type: 'object', properties: {}, required: [], additionalProperties: false }
  }]
}];
