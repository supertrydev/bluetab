export const REMINDER_PRESETS = [
  { id: 'minutes30', label: 'options.reminderQuickPicker.presets.minutes30', minutes: 30 },
  { id: 'hour1', label: 'options.reminderQuickPicker.presets.hour1', minutes: 60 },
  { id: 'hours2', label: 'options.reminderQuickPicker.presets.hours2', minutes: 120 },
  { id: 'tomorrow9am', label: 'options.reminderQuickPicker.presets.tomorrow9am', minutes: null },
] as const;

export type ReminderPreset = typeof REMINDER_PRESETS[number]['id'];
export const DEFAULT_REMINDER_PRESET = REMINDER_PRESETS[0].id;

export function isReminderPreset(value: unknown): value is ReminderPreset {
  return REMINDER_PRESETS.some(({ id }) => id === value);
}

export function getReminderPresetTime(id: ReminderPreset, now = Date.now()): number {
  const preset = REMINDER_PRESETS.find(item => item.id === id)!;
  if (preset.minutes !== null) return now + preset.minutes * 60_000;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return tomorrow.getTime();
}

export function isFutureReminderTime(fireAt: number, now = Date.now()): boolean {
  return Number.isFinite(fireAt) && fireAt > now;
}

export type NoteReminderTiming = { preset: ReminderPreset } | { fireAt: number };
