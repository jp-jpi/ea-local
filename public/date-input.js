import { dateValue } from '/hierarchy.mjs';
import { formatDate, parseDateInput } from '/date-format.mjs';

const controls = new WeakMap();

// Keep keyboard entry in a plain text input. Native date editors rebuild their
// segments when constraints change, which can discard partially entered dates.
export function enhanceDateInput(input) {
  if (controls.has(input)) return;
  const value = input.value, maximum = input.max || '', wrapper = document.createElement('span'), picker = document.createElement('input'), button = document.createElement('button');
  wrapper.className = 'date-input-control';
  input.parentNode.insertBefore(wrapper, input);
  input.type = 'text'; input.placeholder = 'MM/DD/YYYY'; input.maxLength = 10; input.inputMode = 'numeric';
  input.pattern = '\\d{1,2}/\\d{1,2}/\\d{4}'; input.title = 'Enter a date as MM/DD/YYYY'; input.classList.add('date-text-input'); input.removeAttribute('max');
  picker.type = 'date'; picker.tabIndex = -1; picker.className = 'date-calendar-input'; picker.setAttribute('aria-hidden', 'true');
  // The calendar is a chooser, not a second submitted/validated form field.
  picker.setAttribute('form', 'ea-calendar-picker-only');
  button.type = 'button'; button.className = 'date-calendar-button';
  const label = input.getAttribute('aria-label') || input.closest('label')?.firstChild?.textContent?.trim() || 'date';
  button.setAttribute('aria-label', `Choose ${label} from calendar`); button.title = 'Choose from calendar';
  wrapper.append(input, picker, button); controls.set(input, { picker, button, maximum: '' });
  function syncPicker() { const date = parseDateInput(input.value); if (picker.value !== date) picker.value = date; }
  function validate() {
    const date = parseDateInput(input.value), limit = controls.get(input).maximum;
    input.setCustomValidity(input.value && !date ? 'Enter a valid date as MM/DD/YYYY.' : date && limit && date > limit ? `Date must be on or before ${formatDate(limit)}.` : '');
  }
  input.addEventListener('input', () => { input.setCustomValidity(''); syncPicker(); });
  input.addEventListener('change', validate);
  input.form?.addEventListener('reset', () => queueMicrotask(syncPicker));
  button.addEventListener('click', () => { syncPicker(); if (!input.disabled) picker.showPicker(); });
  picker.addEventListener('change', () => {
    if (input.disabled) return;
    input.value = picker.value ? formatDate(picker.value) : '';
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); input.focus();
  });
  setDateInputValue(input, value); setDateMaximum(input, maximum); setDateDisabled(input, input.disabled);
}

export function readDateInput(input) { return parseDateInput(input.value); }

export function setDateInputValue(input, value) {
  const display = value ? formatDate(value) : '';
  if (input.value !== display) input.value = display;
  const state = controls.get(input), date = dateValue(value) === null ? '' : value;
  if (state && state.picker.value !== date) state.picker.value = date;
}

export function setDateMaximum(input, value) {
  const state = controls.get(input); if (!state) return;
  const maximum = dateValue(value) === null ? '' : value;
  if (state.maximum === maximum) return;
  state.maximum = maximum;
  if (maximum) state.picker.max = maximum; else state.picker.removeAttribute('max');
}

export function setDateDisabled(input, disabled) {
  if (input.disabled !== disabled) input.disabled = disabled;
  const state = controls.get(input); if (!state) return;
  if (state.picker.disabled !== disabled) state.picker.disabled = disabled;
  if (state.button.disabled !== disabled) state.button.disabled = disabled;
}
