import type { Reminder } from '@/types/productivity';

export function activeReminders(reminders: Reminder[], now = Date.now()): Reminder[] {
  return reminders.filter(reminder => reminder.fireAt > now).sort((a, b) => a.fireAt - b.fireAt);
}

export function formatReminderWhen(
  timestamp: number, now: Date, time: (date: Date) => string, shortDate: (date: Date) => string,
  todayAt: (time: string) => string, tomorrowAt: (time: string) => string,
): string {
  const date = new Date(timestamp);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = date.toDateString();
  const clock = time(date);
  if (day === now.toDateString()) return todayAt(clock);
  if (day === tomorrow.toDateString()) return tomorrowAt(clock);
  return shortDate(date) + ' ' + clock;
}
