import { AppError } from './openai.mjs';
import { getSample, runProjectTool } from './project.mjs';

const empty = { type: 'object', properties: {}, required: [], additionalProperties: false };
const params = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const field = (type, description, extra = {}) => ({ type, description, ...extra });
export function projectToolDefinitions(writable = false) {
  const tools = [
    { type: 'function', name: 'validate_project', description: 'Validate the currently selected project or sample and return its Gantt data, reported progress, and findings. Read-only. Run this before answering project-specific questions.', parameters: empty, strict: true },
    { type: 'function', name: 'get_project', description: 'Read the currently selected project, tasks, and unsaved state. Returns no local filesystem paths.', parameters: empty, strict: true }
  ];
  if (writable) tools.push(
    { type: 'function', name: 'create_project', description: 'Create a new local project only when requested. Opens a native folder chooser for the user. Files include a CSV register and HTML Gantt. Does not overwrite an existing project folder.', strict: true, parameters: params({ name: field('string', 'Project name.', { maxLength: 120 }), description: field('string', 'Project purpose; use an empty string if unspecified.', { maxLength: 2000 }), template: field('string', 'Use empty unless the user requests sample tasks.', { enum: ['empty', 'baseline'] }) }) },
    { type: 'function', name: 'open_project', description: 'Open an existing local project only when requested. The user selects its project file or CSV in a native file chooser. Unsaved drafts require a user decision.', parameters: empty, strict: true },
    { type: 'function', name: 'add_task', description: 'Add a validated milestone, task, or subtask as an unsaved draft. Read the project first. A milestone is a top-level goal container; a task requires a milestone parent; a subtask requires a task parent. Numbers such as 1.1.1 are assigned automatically. A milestone has one required reporting_date; it belongs to the current project. Task summary dates and container progress roll up from children. Task/subtask dates must be on or before their milestone reporting date. Ask for missing dates; never invent them. Saving is separate.', strict: true, parameters: params({ title: field('string', 'Item title.', { maxLength: 300 }), owner: field('string', 'Owner or empty if unknown.', { maxLength: 150 }), type: field('string', 'Hierarchy level.', { enum: ['milestone', 'task', 'subtask'] }), parent_id: field('string', 'Parent number or stable ID. Empty for a milestone.', { maxLength: 64 }), reporting_date: field('string', 'Required YYYY-MM-DD for a milestone; empty for tasks/subtasks.', { maxLength: 10 }), start: field('string', 'YYYY-MM-DD for a leaf task. Empty for a summary.', { maxLength: 10 }), finish: field('string', 'YYYY-MM-DD for a leaf task. Empty for a summary.', { maxLength: 10 }), progress_percent: field('number', 'Leaf reported progress, 0–100. Use 0 for a summary.', { minimum: 0, maximum: 100 }), depends_on: field('array', 'Predecessor numbers or stable IDs. Do not select self, parent, or children.', { items: { type: 'string' }, maxItems: 500 }) }) },
    { type: 'function', name: 'update_task', description: 'Validate and edit an existing hierarchy item as an unsaved draft. Use null for unspecified fields. Parent placement determines numbering; stable record IDs do not change. Milestone reporting_date is fixed; child dates must be on or before it. Task summary dates and container progress derive from children. Saving is separate.', strict: true, parameters: params({ task_id: field('string', 'Existing item number or stable ID.'), title: field(['string', 'null'], 'New title or null.', { maxLength: 300 }), owner: field(['string', 'null'], 'New owner or null.', { maxLength: 150 }), type: field(['string', 'null'], 'New level or null.', { enum: ['task', 'milestone', 'subtask', null] }), parent_id: field(['string', 'null'], 'New parent number/ID, empty for milestone, or null to keep.', { maxLength: 64 }), reporting_date: field(['string', 'null'], 'New milestone reporting date or null to keep.', { maxLength: 10 }), start: field(['string', 'null'], 'New leaf start date or null.', { maxLength: 10 }), finish: field(['string', 'null'], 'New leaf finish date or null.', { maxLength: 10 }), progress_percent: field(['number', 'null'], 'New leaf progress or null.', { minimum: 0, maximum: 100 }), depends_on: field(['array', 'null'], 'New predecessor numbers/IDs or null.', { items: { type: 'string' }, maxItems: 500 }) }) },
    { type: 'function', name: 'remove_task', description: 'Remove a task from the unsaved draft only when explicitly requested. Blocks removal if other tasks depend on it. Saving is separate.', strict: true, parameters: params({ task_id: field('string', 'Existing Task ID to remove.') }) },
    { type: 'function', name: 'save_project', description: 'Save the current real project only when requested. Task changes are validated before acceptance; project findings are advisory when saving existing records. Preserves a CSV backup, detects external edits, and refreshes exports. Report any remaining findings and export errors accurately.', parameters: empty, strict: true },
    { type: 'function', name: 'show_project_folder', description: 'Show the current real project folder in File Explorer when requested. Does not access any arbitrary path.', parameters: empty, strict: true }
  );
  return [{ type: 'namespace', name: 'project', description: 'Local project files, task drafts, validation, and Gantt tools.', tools }];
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
  if (name === 'get_project') return { result: context.target === 'workspace' ? workspace.forModel() : { project: getSample(context.target), validation: runProjectTool(context.target), dirty: false }, readOnly: true };
  if (!access) throw new AppError('File operations are available in the desktop application.', 400);
  let state;
  if (name === 'create_project' || name === 'open_project') {
    if (workspace.isDirty()) {
      if (!await access.confirmDiscard()) return { result: { canceled: true, message: 'The user kept the existing draft.' } };
    }
    if (name === 'create_project') {
      const parent = await access.chooseParent(args.name); check();
      if (!parent) return { result: { canceled: true } };
      // Opening the saved source first discards only the draft the user explicitly chose to discard.
      if (workspace.isDirty()) await workspace.reload({ discard: true });
      state = await workspace.create(parent, { name: args.name, description: args.description, sampleId: args.template === 'baseline' ? 'baseline' : null });
    } else {
      const file = await access.chooseProjectFile(); check();
      if (!file) return { result: { canceled: true } };
      state = await workspace.openFile(file, { discard: true });
    }
    context.target = 'workspace';
  } else {
    real();
    const resolve = value => workspace.snapshot().project.tasks.find(t => t.id === value || t.number === value)?.id || value;
    if (name === 'add_task') state = await workspace.setTask('create', { title: args.title, owner: args.owner, type: args.type, reportingDate: args.reporting_date, parentId: args.parent_id ? resolve(args.parent_id) : null, start: args.start, finish: args.finish, progress: args.progress_percent / 100, dependsOn: args.depends_on.map(resolve) });
    else if (name === 'update_task') state = await workspace.setTask('update', { id: resolve(args.task_id), title: args.title, owner: args.owner, type: args.type, reportingDate: args.reporting_date, ...(args.parent_id == null ? {} : { parentId: args.parent_id ? resolve(args.parent_id) : null }), start: args.start, finish: args.finish, progress: args.progress_percent == null ? null : args.progress_percent / 100, dependsOn: args.depends_on?.map(resolve) });
    else if (name === 'remove_task') state = await workspace.removeTask(resolve(args.task_id));
    else if (name === 'save_project') state = await workspace.save();
    else if (name === 'show_project_folder') { await access.showFolder(await workspace.fileFor('folder')); return { result: { shown: true } }; }
    else throw new AppError('That project tool is unavailable.', 400, 'tool_not_allowed');
  }
  return { result: workspace.forModel(), state };
}
