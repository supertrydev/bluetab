import { getReminderPresetTime } from '../reminder-presets';

it.each([['minutes30', 30], ['hour1', 60], ['hours2', 120]] as const)(
  'sets %s by elapsed minutes',
  (preset, minutes) => {
    const now = new Date(2026, 2, 8, 1, 55).getTime();
    expect(getReminderPresetTime(preset, now)).toBe(now + minutes * 60_000);
  },
);

it.each([[2, 7], [9, 31], [11, 31]])('sets tomorrow to 9am local time from month %s day %s', (month, day) => {
  const now = new Date(2026, month, day, 20, 30).getTime();
  expect(getReminderPresetTime('tomorrow9am', now)).toBe(new Date(2026, month, day + 1, 9).getTime());
});
