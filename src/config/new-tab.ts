export const NEW_TAB_SECTIONS = ['clock', 'recentGroups', 'quickNote', 'reminders'] as const;
export type NewTabSection = typeof NEW_TAB_SECTIONS[number];
export const NEW_TAB_FOCUS_OPTIONS = ['searchBox', 'addressBar'] as const;
export type NewTabFocus = typeof NEW_TAB_FOCUS_OPTIONS[number];
export const NEW_TAB_BACKGROUNDS = ['pearl', 'prism', 'peach', 'lagoon', 'orchid', 'meadow', 'plain'] as const;
export type NewTabBackground = typeof NEW_TAB_BACKGROUNDS[number];
export type NewTabHomeSettings = Partial<Record<NewTabSection, boolean>> & {
  focus?: NewTabFocus;
  background?: NewTabBackground;
};

export function resolveNewTabFocus(value: unknown): NewTabFocus {
  return value === 'addressBar' ? 'addressBar' : 'searchBox';
}

export function resolveNewTabBackground(value: unknown): NewTabBackground {
  return NEW_TAB_BACKGROUNDS.find(name => name === value) ?? 'pearl';
}

export function validateNewTabHome(value: unknown): NewTabHomeSettings {
  const settings: NewTabHomeSettings = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const fields = value as Record<string, unknown>;
    if (fields.focus !== undefined) settings.focus = resolveNewTabFocus(fields.focus);
    if (fields.background !== undefined) settings.background = resolveNewTabBackground(fields.background);
    for (const key of NEW_TAB_SECTIONS) {
      if (typeof fields[key] === 'boolean') settings[key] = fields[key];
    }
  }
  return settings;
}
