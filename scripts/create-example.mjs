import path from 'node:path';
import { mkdir, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ProjectWorkspace, FILES } from '../lib/workspace.mjs';

const parent = fileURLToPath(new URL('../examples/', import.meta.url));
const selected = path.join(parent, 'File Workflow Demo', FILES.project);
await mkdir(parent, { recursive: true });
const workspace = new ProjectWorkspace();
let exists = true;
try { await access(selected); } catch (error) { if (error.code !== 'ENOENT') throw error; exists = false; }
const state = exists ? await workspace.openFile(selected) : await workspace.create(parent, { name: 'File Workflow Demo', description: 'Synthetic launch tasks for trying the local file workflow. These are examples, not commitments.', sampleId: 'baseline' });
if (state.artifactError) throw new Error(state.artifactError);
console.log(JSON.stringify({ folder: state.folder, files: state.files, validation: state.result.status, tasks: state.result.taskCount }, null, 2));
