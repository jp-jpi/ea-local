import { hierarchyProject } from './hierarchy.mjs';
import { formatDate, formatTimestamp } from './date-format.mjs';
const DAY = 86400000;
const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stamp = date => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms : NaN;
};
const short = ms => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function ganttSvg(chart, name = 'Project') {
  if (!chart?.tasks?.length) return '';
  const start = stamp(chart.start), finish = stamp(chart.finish);
  if (!Number.isFinite(start) || !Number.isFinite(finish) || finish < start) return '';
  const days = Math.round((finish - start) / DAY) + 1;
  if (days > 3660) return '';
  const unit = days <= 92 ? 'day' : days <= 730 ? 'week' : 'month';
  const columns = [];
  if (unit !== 'month') {
    const step = unit === 'day' ? 1 : 7;
    for (let d = start; d <= finish; d += step * DAY) columns.push({ start: d, finish: Math.min(d + step * DAY, finish + DAY) });
  } else {
    let d = start;
    while (d <= finish) {
      const date = new Date(d);
      const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
      columns.push({ start: d, finish: Math.min(next, finish + DAY) }); d = next;
    }
  }
  const label = 245, cell = unit === 'day' ? 38 : unit === 'week' ? 76 : 80, row = 49, header = 70;
  const width = label + cell * columns.length + 12, height = header + chart.tasks.length * row + 8;
  const nodes = [];
  const text = (x, y, value, size = 13, fill = '#334c5a', extra = '') => `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" ${extra}>${xml(value)}</text>`;
  const rect = (x, y, w, h, fill, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="${rx}"/>`;
  const position = ms => {
    if (ms <= start) return label;
    if (ms >= finish + DAY) return label + columns.length * cell;
    const i = columns.findIndex(c => ms < c.finish);
    const c = columns[i]; return label + (i + (ms - c.start) / (c.finish - c.start)) * cell;
  };
  nodes.push(text(12, 21, `${formatDate(chart.start)} – ${formatDate(chart.finish)}`, 12, '#71818b'));
  nodes.push(text(12, 52, 'TASK / OWNER', 11, '#81919a'));
  columns.forEach((column, i) => {
    const date = new Date(column.start), x = label + i * cell;
    if (unit === 'day' && [0, 6].includes(date.getUTCDay())) nodes.push(rect(x, 28, cell, height - 28, '#f4f7f9'));
    const value = unit === 'day' ? date.getUTCDate() : unit === 'week' ? short(column.start) : date.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    nodes.push(text(x + cell / 2, 46, value, 13, '#637987', 'text-anchor="middle"'));
    if (unit === 'day') nodes.push(text(x + cell / 2, 62, ['S', 'M', 'T', 'W', 'T', 'F', 'S'][date.getUTCDay()], 10, '#94a0a9', 'text-anchor="middle"'));
    nodes.push(`<line x1="${x}" y1="${header}" x2="${x}" y2="${height}" stroke="#edf1f3"/>`);
  });
  chart.tasks.forEach((task, i) => {
    const y = header + i * row;
    nodes.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#edf1f3"/>`);
    const title = `${task.number || task.id || ''} ${String(task.title || '(Untitled)')}`, indent = 12 + Math.min(task.depth || 0, 3) * 12;
    nodes.push(`<g><title>${xml(title)}</title>${text(indent, y + 20, title.length > 27 ? `${title.slice(0, 25)}…` : title, 13)}${text(indent, y + 37, `${task.type} · ${task.owner || 'Unassigned'}`, 11, '#8b9aa4')}</g>`);
    const a = stamp(task.start), b = stamp(task.finish);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return;
    const x = position(a) + 3, w = Math.max(4, position(b + DAY) - position(a) - 6), cy = y + 24;
    nodes.push(`<g><title>${xml(`${task.number || task.id}: ${task.type === 'milestone' ? `reporting date ${formatDate(task.reportingDate || task.finish)}` : `${formatDate(task.start)} to ${formatDate(task.finish)}`}; ${task.isSummary ? 'rollup' : 'reported'} progress ${Math.round((task.progress ?? 0) * 100)}%`)}</title>`);
    if (task.type === 'milestone') {
      const center = (position(a) + position(a + DAY)) / 2;
      nodes.push(`<path d="M${center},${cy - 8} l8,8 -8,8 -8,-8 Z" fill="#bc8125"/>`);
    } else if (task.isSummary) {
      const color = '#415e78';
      nodes.push(rect(x, y + 17, w, 14, color, 2));
      nodes.push(`<path d="M${x},${y + 17} v20 M${x + w},${y + 17} v20" stroke="${color}" stroke-width="3"/>`);
    } else {
      nodes.push(rect(x, y + 14, w, 20, '#d7e9e2', 4));
      if (typeof task.progress === 'number' && task.progress > 0 && task.progress <= 1) nodes.push(rect(x, y + 14, w * task.progress, 20, '#388d75', 4));
      if (w > 42 && typeof task.progress === 'number') nodes.push(text(x + 7, y + 28, `${Math.round(task.progress * 100)}%`, 10, task.progress > .5 ? '#fff' : '#235945'));
    }
    nodes.push('</g>');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="ganttTitle ganttDescription"><title id="ganttTitle">${xml(name)} Gantt</title><desc id="ganttDescription">${xml(`${formatDate(chart.start)} to ${formatDate(chart.finish)}; ${unit} columns. Planned spans and reported progress; not a capacity or critical-path analysis.`)}</desc>${nodes.join('')}</svg>`;
}

export function ganttDocument(project, result, sourceHash, generatedAt) {
  const items = hierarchyProject(project).tasks;
  const findings = result.findings.map(f => `<li><strong>${xml(f.severity)} · ${xml(items.find(t => t.id === f.taskId)?.number || 'Project')}</strong>: ${xml(f.message)}</li>`).join('');
  return `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(project.name)} — Gantt</title><style>body{font:16px system-ui,sans-serif;color:#19252e;background:#f2f5f7;margin:0;padding:32px}main{background:white;border:1px solid #dce3e8;border-radius:12px;padding:28px;max-width:1600px;margin:auto}h1{margin-top:0}.chart{overflow:auto}svg{display:block;font-family:system-ui,sans-serif}small{color:#62717c}li{margin:8px 0}code{overflow-wrap:anywhere}@media print{body{padding:0;background:white}main{border:0;padding:0}.chart{overflow:visible}svg{max-width:100%;height:auto}}</style></head><body><main><h1>${xml(project.name)}</h1><p>${xml(project.description)}</p><p>Validation: <strong>${xml(result.status)}</strong> · ${result.taskCount} tasks and milestones · ${result.completion == null ? 'Progress not available' : `${Math.round(result.completion * 100)}% reported progress`}</p><div class="chart">${ganttSvg(result.chart, project.name) || '<p>No dated tasks to display.</p>'}</div><p>${xml(result.completionBasis || '')}</p><h2>Validation findings</h2>${findings ? `<ul>${findings}</ul>` : '<p>No findings in the supported checks.</p>'}<p>${result.limitations.map(xml).join(' ')}</p><hr><small>Generated ${xml(formatTimestamp(generatedAt))} from Task Register.csv. Save the project in EA Local to refresh this view after edits.<br>Register SHA-256: <code>${xml(sourceHash)}</code></small></main></body></html>`;
}
