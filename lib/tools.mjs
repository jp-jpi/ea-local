import { randomUUID } from 'node:crypto';
import { AppError } from './openai.mjs';
import { getSample, runProjectTool } from './project.mjs';

const empty = { type: 'object', properties: {}, required: [], additionalProperties: false };
const params = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const field = (type, description, extra = {}) => ({ type, description, ...extra });
export function projectToolDefinitions(writable = false) {
  const tools = [
    { type: 'function', name: 'validate_project', description: 'Validate the currently selected project or sample and return its Gantt data, reported progress, and findings. Read-only. Run this before answering project-specific questions.', parameters: empty, strict: true },
    { type: 'function', name: 'get_project', description: 'Read the currently selected project, tasks, item notes, linked-file names and automatic save status. File links are references; file contents have not been read. Returns no local filesystem paths.', parameters: empty, strict: true }
  ];
  if (writable) tools.push(
    { type: 'function', name: 'create_project', description: 'Create a new local project only when requested. Opens a native folder chooser for the user. Files include a CSV register and HTML Gantt. Does not overwrite an existing project folder.', strict: true, parameters: params({ name: field('string', 'Project name.', { maxLength: 120 }), description: field('string', 'Project purpose; use an empty string if unspecified.', { maxLength: 2000 }), template: field('string', 'Use empty unless the user requests sample tasks.', { enum: ['empty', 'baseline'] }) }) },
    { type: 'function', name: 'list_projects', description: 'List saved local projects by name and opaque ID. Returns no filesystem paths. Use before opening a project; ask the user if names are ambiguous.', parameters: empty, strict: true },
    { type: 'function', name: 'open_project', description: 'Open a saved local project only when requested. Use its project_id from list_projects. Project selection does not open a file chooser.', parameters: params({ project_id: field('string', 'Opaque saved-project ID from list_projects.', { maxLength: 36 }) }), strict: true },
    { type: 'function', name: 'add_task', description: 'Add a validated milestone, task, or subtask and save it automatically. Read the project first. A milestone is a top-level goal container; a task requires a milestone parent; a subtask requires a task parent. Numbers such as 1.1.1 are assigned automatically. A milestone has one required reporting_date; it belongs to the current project. Task summary dates and container progress roll up from children. Task/subtask dates must be on or before their milestone reporting date. Ask for missing dates; never invent them. Accepted changes save immediately; do not ask for a separate save.', strict: true, parameters: params({ title: field('string', 'Item title.', { maxLength: 300 }), owner: field('string', 'Exact existing team or member name; empty assigns the whole default team. Use Teams setup to add members; use assign_item for subsets.', { maxLength: 150 }), type: field('string', 'Hierarchy level.', { enum: ['milestone', 'task', 'subtask'] }), parent_id: field('string', 'Parent number or stable ID. Empty for a milestone.', { maxLength: 64 }), reporting_date: field('string', 'Required YYYY-MM-DD for a milestone; empty for tasks/subtasks.', { maxLength: 10 }), start: field('string', 'YYYY-MM-DD for a leaf task. Empty for a summary.', { maxLength: 10 }), finish: field('string', 'YYYY-MM-DD for a leaf task. Empty for a summary.', { maxLength: 10 }), progress_percent: field('number', 'Leaf reported progress, 0–100. Use 0 for a summary.', { minimum: 0, maximum: 100 }), depends_on: field('array', 'Predecessor numbers or stable IDs. Do not select self, parent, or children.', { items: { type: 'string' }, maxItems: 500 }) }) },
    { type: 'function', name: 'update_task', description: 'Validate and edit an existing hierarchy item and save the validated change automatically. Use null for unspecified fields. Parent placement determines numbering; stable record IDs do not change. Milestone reporting_date is fixed; child dates must be on or before it. Task summary dates and container progress derive from children. Accepted changes save immediately; do not ask for a separate save.', strict: true, parameters: params({ task_id: field('string', 'Existing item number or stable ID.'), title: field(['string', 'null'], 'New title or null.', { maxLength: 300 }), owner: field(['string', 'null'], 'Exact existing team/member name, or null to retain assignment. Use assign_item for explicit selections.', { maxLength: 150 }), type: field(['string', 'null'], 'New level or null.', { enum: ['task', 'milestone', 'subtask', null] }), parent_id: field(['string', 'null'], 'New parent number/ID, empty for milestone, or null to keep.', { maxLength: 64 }), reporting_date: field(['string', 'null'], 'New milestone reporting date or null to keep.', { maxLength: 10 }), start: field(['string', 'null'], 'New leaf start date or null.', { maxLength: 10 }), finish: field(['string', 'null'], 'New leaf finish date or null.', { maxLength: 10 }), progress_percent: field(['number', 'null'], 'New leaf progress or null.', { minimum: 0, maximum: 100 }), depends_on: field(['array', 'null'], 'New predecessor numbers/IDs or null.', { items: { type: 'string' }, maxItems: 500 }) }) },
    { type: 'function', name: 'assign_item', description: 'Assign an existing item to a whole project team or selected members. Read get_project for stable team and member IDs first. Empty member_ids assigns the whole team; one or more IDs assigns those members. Saves automatically.', strict: true, parameters: params({ task_id: field('string', 'Item number or stable ID.'), team_id: field('string', 'Existing team ID from get_project.', { maxLength: 36 }), member_ids: field('array', 'Existing member IDs within that team; empty means whole team.', { items: { type: 'string' }, maxItems: 100 }) }) },
    { type: 'function', name: 'remove_task', description: 'Remove a task and save automatically only when explicitly requested. Blocks removal if other tasks depend on it or it contains children. Accepted changes save immediately; do not ask for a separate save.', strict: true, parameters: params({ task_id: field('string', 'Existing Task ID to remove.') }) },
    { type: 'function', name: 'show_project_folder', description: 'Show the current real project folder in File Explorer when requested. Does not access any arbitrary path.', parameters: empty, strict: true }
  );
  return [{ type: 'namespace', name: 'project', description: 'Local project files, automatically saved tasks, validation, and Gantt tools.', tools }];
}

export function validateToolArguments(name, value, definitions) {
  const definition = definitions[0].tools.find(t => t.name === name);
  if (!definition) throw new AppError('The model requested an unavailable tool. No project action was performed.', 400, 'tool_not_allowed');
  const schema = definition.parameters;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !Object.hasOwn(schema.properties, key)) || schema.required.some(key => !Object.hasOwn(value, key))) throw new AppError('The model returned invalid tool arguments. The tool request was rejected.', 400, 'tool_arguments_invalid');
  for (const [key, v] of Object.entries(value)) {
    const rule = schema.properties[key], types = Array.isArray(rule.type) ? rule.type : [rule.type];
    const type = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
    if (!types.includes(type) || (rule.enum && !rule.enum.includes(v)) || (type === 'string' && v.length > (rule.maxLength ?? 6000)) || (type === 'number' && (!Number.isFinite(v) || v < (rule.minimum ?? -Infinity) || v > (rule.maximum ?? Infinity)))) throw new AppError(`The model returned an invalid ${key} field. No tool was run.`, 400, 'tool_arguments_invalid');
    if (type === 'array' && (v.length > (rule.maxItems ?? 500) || v.some(x => typeof x !== 'string' || x.length > 64))) throw new AppError('The model returned invalid dependency IDs. No tool was run.', 400, 'tool_arguments_invalid');
  }
  return value;
}

export async function executeProjectTool(name, args, context) {
  const { workspace, access, signal } = context;
  const check = () => { if (signal?.aborted) throw new AppError('The request was stopped before the project action.', 499, 'request_stopped'); };
  const real = () => { if (context.target !== 'workspace' || !workspace.snapshot()) throw new AppError('Select a real project before editing or saving. Create or open one using the project tools.', 400); };
  check();
  if (name === 'validate_project') return { result: context.target === 'workspace' ? workspace.snapshot().result : runProjectTool(context.target), readOnly: true };
  if (name === 'list_projects') { if (!context.projectLibrary) throw new AppError('The saved project list is unavailable.', 400); return { result: await context.projectLibrary.forModel(workspace.snapshot()?.files.project), readOnly: true }; }
  if (name === 'get_project') return { result: context.target === 'workspace' ? workspace.forModel() : { project: getSample(context.target), validation: runProjectTool(context.target), dirty: false }, readOnly: true };
  if (!access) throw new AppError('File operations are available in the desktop application.', 400);
  let state;
  if (name === 'create_project' || name === 'open_project') {
    if (name === 'create_project') {
      const parent = await access.chooseParent(args.name); check();
      if (!parent) return { result: { canceled: true } };
      state = await workspace.create(parent, { teams: [{ id: randomUUID(), name: 'Project team', members: [] }], name: args.name, description: args.description, sampleId: args.template === 'baseline' ? 'baseline' : null });
    } else {
      if (!context.projectLibrary) throw new AppError('The saved project list is unavailable.', 400);
      check(); state = await context.projectLibrary.open(workspace, args.project_id);
    }
    if (name === 'create_project') await context.projectLibrary?.remember(state);
    context.target = 'workspace';
  } else {
    real();
    if (['add_task', 'update_task', 'assign_item'].includes(name) && !workspace.snapshot().project.teams) throw new AppError('Set up this project’s teams through Teams before changing item assignments or work.', 422, 'teams_required');
    const resolve = value => workspace.snapshot().project.tasks.find(t => t.id === value || t.number === value)?.id || value;
    if (name === 'assign_item') state = await workspace.setTask('update', { id: resolve(args.task_id), assignment: { teamId: args.team_id, mode: args.member_ids.length ? 'members' : 'team', memberIds: args.member_ids } });
    else if (name === 'add_task') state = await workspace.setTask('create', { title: args.title, owner: args.owner, type: args.type, reportingDate: args.reporting_date, parentId: args.parent_id ? resolve(args.parent_id) : null, start: args.start, finish: args.finish, progress: args.progress_percent / 100, dependsOn: args.depends_on.map(resolve) });
    else if (name === 'update_task') state = await workspace.setTask('update', { id: resolve(args.task_id), title: args.title, owner: args.owner, type: args.type, reportingDate: args.reporting_date, ...(args.parent_id == null ? {} : { parentId: args.parent_id ? resolve(args.parent_id) : null }), start: args.start, finish: args.finish, progress: args.progress_percent == null ? null : args.progress_percent / 100, dependsOn: args.depends_on?.map(resolve) });
    else if (name === 'remove_task') state = await workspace.removeTask(resolve(args.task_id));
    else if (name === 'show_project_folder') { await access.showFolder(await workspace.fileFor('folder')); return { result: { shown: true } }; }
    else throw new AppError('That project tool is unavailable.', 400, 'tool_not_allowed');
  }
  return { result: { ...workspace.forModel(), ...(context.projectLibrary?.warning ? { projectListWarning: context.projectLibrary.warning } : {}) }, state };
}
