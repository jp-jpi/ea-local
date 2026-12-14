import { dateValue } from './hierarchy.mjs';

// Format calendar dates directly so local time zones cannot shift the day.
export function formatDate(value) {
  if (dateValue(value) === null) return value || 'Unknown';
  const [year, month, day] = value.split('-');
  return `${month}/${day}/${year}`;
}

export function formatTimestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value || 'Unknown';
  return date.toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
