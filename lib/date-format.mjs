import { dateValue } from './hierarchy.mjs';

// Format calendar dates directly so local time zones cannot shift the day.
export function formatDate(value) {
  if (dateValue(value) === null) return value || 'Unknown';
  const [year, month, day] = value.split('-');
  return `${month}/${day}/${year}`;
}

export function parseDateInput(value) {
  if (typeof value !== 'string') return '';
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  if (!parts || Number(parts[3]) < 1) return '';
  const iso = `${parts[3]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
  return dateValue(iso) === null ? '' : iso;
}

export function formatTimestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value || 'Unknown';
  return date.toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
