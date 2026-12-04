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
    { type: 'function', name: 'add_task', description: 'Add a task to the selected real project as an unsaved draft. The app assigns a stable ID. Do not invent owners or dates; empty strings preserve unknowns, which validation flags. Saving is a separate explicit action.', strict: true, parameters: params({ title: field('string', 'Task title.', { maxLength: 300 }), owner: field('string', 'Owner or empty if unknown.', { maxLength: 150 }), type: field('string', 'Task type.', { enum: ['task', 'milestone'] }), start: field('string', 'YYYY-MM-DD or empty if unknown.', { maxLength: 10 }), finish: field('string', 'YYYY-MM-DD or empty if unknown.', { maxLength: 10 }), progress_percent: field('number', 'Reported progress, 0 through 100.', { minimum: 0, maximum: 100 }), depends_on: field('array', 'Predecessor Task IDs; finish-to-start with no lag.', { items: { type: 'string' }, maxItems: 500 }) }) },
    { type: 'function', name: 'update_task', description: 'Edit a selected real project task in the unsaved draft. Use null to keep each unspecified field. Task ID is immutable. Saving is separate.', strict: true, parameters: params({ task_id: field('string', 'Existing stable Task ID.'), title: field(['string', 'null'], 'New title or null.', { maxLength: 300 }), owner: field(['string', 'null'], 'New owner or null.', { maxLength: 150 }), type: field(['string', 'null'], 'New type or null.', { enum: ['task', 'milestone', null] }), start: field(['string', 'null'], 'New YYYY-MM-DD, empty to clear, or null to keep.', { maxLength: 10 }), finish: field(['string', 'null'], 'New YYYY-MM-DD, empty to clear, or null to keep.', { maxLength: 10 }), progress_percent: field(['number', 'null'], 'New reported progress, or null.', { minimum: 0, maximum: 100 }), depends_on: field(['array', 'null'], 'New predecessor IDs, or null.', { items: { type: 'string' }, maxItems: 500 }) }) },
    { type: 'function', name: 'remove_task', description: 'Remove a task from the unsaved draft only when explicitly requested. Blocks removal if other tasks depend on it. Saving is separate.', strict: true, parameters: params({ task_id: field('string', 'Existing Task ID to remove.') }) },
    { type: 'function', name: 'save_project', description: 'Save the current real project only when the user requests saving. Validates first, preserves a CSV backup, detects external edits, and refreshes Gantt.html and Validation.json.', parameters: empty, strict: true },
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
    if (name === 'add_task') state = await workspace.setTask('create', { title: args.title, owner: args.owner, type: args.type, start: args.start, finish: args.finish, progress: args.progress_percent / 100, dependsOn: args.depends_on });
    else if (name === 'update_task') state = await workspace.setTask('update', { id: args.task_id, title: args.title, owner: args.owner, type: args.type, start: args.start, finish: args.finish, progress: args.progress_percent == null ? null : args.progress_percent / 100, dependsOn: args.depends_on });
    else if (name === 'remove_task') state = await workspace.removeTask(args.task_id);
    else if (name === 'save_project') state = await workspace.save();
    else if (name === 'show_project_folder') { await access.showFolder(await workspace.fileFor('folder')); return { result: { shown: true } }; }
    else throw new AppError('That project tool is unavailable.', 400, 'tool_not_allowed');
  }
  return { result: workspace.forModel(), state };
}
