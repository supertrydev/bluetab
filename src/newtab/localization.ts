import { NEW_TAB_STRINGS } from '@/i18n/new-tab-strings';
import type { Settings } from '@/types/models';

export type NewTabLanguage = 'en' | 'tr' | 'es' | 'pt-BR' | 'id' | 'ar';
type NewTabLanguagePreference = Settings['language'] | null | undefined;

function getBrowserLanguage(): string | null {
  try {
    return chrome?.i18n?.getUILanguage?.() ?? navigator.language ?? null;
  } catch {
    return typeof navigator !== 'undefined' ? navigator.language : null;
  }
}

export function normalizeNewTabLanguage(value: string | null | undefined): NewTabLanguage {
  const [primaryLanguage] = value?.trim().toLowerCase().split(/[-_]/) ?? [];
  if (primaryLanguage === 'tr') return 'tr';
  if (primaryLanguage === 'es') return 'es';
  if (primaryLanguage === 'pt') return 'pt-BR';
  if (primaryLanguage === 'id') return 'id';
  if (primaryLanguage === 'ar') return 'ar';
  return 'en';
}

export function resolveNewTabLanguage(preference: NewTabLanguagePreference): NewTabLanguage {
  if (preference === 'en' || preference === 'tr' || preference === 'es' || preference === 'pt-BR' || preference === 'id' || preference === 'ar') {
    return preference;
  }

  return normalizeNewTabLanguage(getBrowserLanguage());
}

export function getNewTabStrings(language: NewTabLanguage) {
  const { tabsCount, ...strings } = NEW_TAB_STRINGS[language];
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = tabsCount;
  return {
    ...strings,
    tabsCount(count: number) {
      const plural = new Intl.PluralRules(language).select(count);
      return (forms[plural] ?? tabsCount.other).replace('{{count}}', new Intl.NumberFormat(getNewTabLocaleTag(language)).format(count));
    },
  };
}

/** Browser locale with region (e.g. "en-GB") when it matches the language, so the clock and date follow the region. */
function getRegionalNewTabLocale(language: NewTabLanguage): string | null {
  let candidate: string | null = null;
  try {
    candidate = chrome?.i18n?.getUILanguage?.() ?? (typeof navigator !== 'undefined' ? navigator.language : null);
  } catch {
    candidate = typeof navigator !== 'undefined' ? navigator.language : null;
  }
  if (!candidate || !/[-_]/.test(candidate)) return null;
  const primary = candidate.toLowerCase().split(/[-_]/)[0];
  const expected = language === 'pt-BR' ? 'pt' : language;
  if (primary !== expected) return null;
  try {
    return Intl.getCanonicalLocales(candidate.replace(/_/g, '-'))[0] ?? null;
  } catch {
    return null;
  }
}

export function getNewTabLocaleTag(language: NewTabLanguage): string {
  const base = getRegionalNewTabLocale(language) ?? language;
  return language === 'ar' ? `${base}-u-nu-latn` : base;
}

export function applyNewTabDocumentMetadata(language: NewTabLanguage): void {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
}

export type NewTabTimeFormat = 'system' | '12h' | '24h';

/**
 * Same rules as formatTime in src/i18n/format.ts: Settings > Time format wins,
 * 'system' follows the locale, and 12-hour clocks drop the leading zero.
 */
export function formatNewTabTime(
  value: number | Date,
  language: NewTabLanguage,
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' },
  timeFormat: NewTabTimeFormat = 'system',
): string {
  const locale = getNewTabLocaleTag(language);
  let effective = options;
  if (options.hour && options.hour12 === undefined && options.hourCycle === undefined) {
    if (timeFormat === '12h') effective = { ...options, hour12: true };
    if (timeFormat === '24h') effective = { ...options, hourCycle: 'h23' };
  }
  let formatter = new Intl.DateTimeFormat(locale, effective);
  if (effective.hour === '2-digit' && formatter.resolvedOptions().hour12) {
    formatter = new Intl.DateTimeFormat(locale, { ...effective, hour: 'numeric' });
  }
  return formatter.format(value instanceof Date ? value : new Date(value));
}

export function formatNewTabDate(
  value: number | Date,
  language: NewTabLanguage,
  options: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' },
): string {
  return new Intl.DateTimeFormat(getNewTabLocaleTag(language), options).format(value instanceof Date ? value : new Date(value));
}
