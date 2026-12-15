import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatTimestamp, parseDateInput } from '../lib/date-format.mjs';
import { ganttSvg } from '../lib/gantt.mjs';

test('American calendar dates preserve leap days and year boundaries without time-zone shifts', () => {
  assert.equal(formatDate('2028-02-29'), '02/29/2028'); assert.equal(formatDate('2027-01-01'), '01/01/2027');
  assert.equal(formatDate('2027-02-30'), '2027-02-30'); assert.equal(formatDate(''), 'Unknown');
  assert.match(formatTimestamp('2027-01-15T12:00:00Z'), /^01\/15\/2027,/);
});

test('Gantt date ranges, descriptions and tooltips use month/day/year', () => {
  const svg = ganttSvg({ start: '2027-01-04', finish: '2027-01-05', tasks: [{ id: 'T', type: 'task', title: 'Synthetic', start: '2027-01-04', finish: '2027-01-05', progress: 0 }] });
  assert.match(svg, /01\/04\/2027/); assert.match(svg, /01\/05\/2027/); assert.doesNotMatch(svg, /2027-01-/);
});


test('typed American dates convert to storage dates only when complete and real', () => {
  for (const text of ['', '1', '12/', '12/2', '12/22/', '12/22/2', '12/22/202']) assert.equal(parseDateInput(text), '', text);
  assert.equal(parseDateInput('12/22/2026'), '2026-12-22'); assert.equal(parseDateInput('1/2/2027'), '2027-01-02'); assert.equal(parseDateInput('02/29/2028'), '2028-02-29');
});

test('typed date parsing rejects rollover, swapped date order and incomplete years', () => {
  for (const text of ['02/29/2027', '02/30/2028', '13/01/2027', '00/15/2027', '12/00/2027', '12/22/26', '12/22/0000', '2027-01-02', '31/12/2027']) assert.equal(parseDateInput(text), '', text);
});
