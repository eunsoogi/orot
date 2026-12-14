import { dateDisplayFormatter } from './dateDisplay';
import { ko } from './ko';

export const defaultLanguage = 'ko' as const;
export const supportedLanguages = [defaultLanguage] as const;

export type SupportedLanguage = (typeof supportedLanguages)[number];
export type TranslationKey = keyof typeof ko;

type Catalog = Record<TranslationKey, string>;
type PlaceholderNames<Message extends string> =
  Message extends `${string}{${infer Name}}${infer Rest}`
    ? Name | PlaceholderNames<Rest>
    : never;
type TranslationArguments<Key extends TranslationKey> = [
  PlaceholderNames<(typeof ko)[Key]>,
] extends [never]
  ? []
  : [values: Record<PlaceholderNames<(typeof ko)[Key]>, string | number>];

const resources: Record<SupportedLanguage, Catalog> = { ko };
const localeTags: Record<SupportedLanguage, string> = { ko: 'ko-KR' };

export function resolveLanguage(
  deviceLocale = Intl.DateTimeFormat().resolvedOptions().locale,
): SupportedLanguage {
  const language = deviceLocale
    .replace(/_/gu, '-')
    .split('-')[0]
    ?.toLowerCase();
  return language === 'ko' ? 'ko' : defaultLanguage;
}

/**
 * BCP 47 tag of the app language. Native surfaces that draw their own dates
 * (such as the system calendar in the date-selection sheet) take this tag
 * explicitly so they follow the app language, not the bundle or system one.
 */
export function appLocaleTag(): string {
  return localeTags[currentLanguage()];
}

/**
 * Language whose catalog app copy uses right now. Reading the device locale
 * constructs an Intl formatter, which costs far more than a catalog lookup,
 * and copy getters call `t()` for every string on every render, thousands of
 * times in one Conversation turn. While the app ships a single catalog every
 * locale resolves to it, so the device locale is not read. Registering a
 * second language makes this resolve the device locale on each call again.
 */
function currentLanguage(): SupportedLanguage {
  return supportedLanguages.length === 1 ? defaultLanguage : resolveLanguage();
}

const currentLocaleTag = appLocaleTag;

export function t<Key extends TranslationKey>(
  key: Key,
  ...args: TranslationArguments<Key>
): string {
  const values = args[0] as Record<string, string | number> | undefined;
  return resources[currentLanguage()][key].replace(
    /\{([A-Za-z][A-Za-z0-9_]*)\}/gu,
    (placeholder, name: string) => {
      const value = values?.[name];
      return value === undefined ? placeholder : String(value);
    },
  );
}

export function formatDate(
  value: Date,
  options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  },
): string {
  return dateDisplayFormatter(currentLocaleTag(), options).format(value);
}

export function formatTime(
  value: Date,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  return dateDisplayFormatter(currentLocaleTag(), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(value);
}

export function formatDateTime(
  value: Date,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  return dateDisplayFormatter(currentLocaleTag(), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(value);
}

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(currentLocaleTag(), options).format(value);
}
