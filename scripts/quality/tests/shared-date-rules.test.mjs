import { invalid, mobileRoot, runRule } from './orot-design-rule-tester.mjs';

/** Place a case in one app file with the production allow list. */
const at = (file, code) => ({
  code,
  filename: `${mobileRoot}/${file}`,
  options: [{ allow: ['src/i18n/'] }],
});
const zone = 'Intl.DateTimeFormat().resolvedOptions().timeZone;';
const key =
  "const two = (value) => String(value).padStart(2, '0');\n`${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;";

runRule('no-raw-date-formatting', {
  valid: [
    "import { formatDate } from '../i18n';\nformatDate(value);",
    "import { deviceTimeZone } from '../i18n/civilTime';\ndeviceTimeZone();",
    'let format: Intl.DateTimeFormat;\ntype Options = Intl.DateTimeFormatOptions;',
    'new Intl.NumberFormat(locale).format(count);',
    'function read(Intl) { return Intl.DateTimeFormat(); }',
    // Numbers share toLocaleString. Without proof of a Date the call is left alone.
    "value.amount.toLocaleString('ko-KR');",
    "count.toLocaleString('ko-KR', { maximumFractionDigits: 1 });",
    'record.savedAt.toLocaleString();',
    'function show(value: number) { return value.toLocaleString(); }',
    // An unpadded same-day identity, clock text and finished keys are not assembled date keys.
    '`${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;',
    "`${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;",
    "import { deviceLocalDateKey } from '@orot/domain';\n`${deviceLocalDateKey(date)}-${String(index).padStart(2, '0')}`;",
    "const day = makeKey(date.getFullYear(), date.getMonth(), date.getDate());\n`${day}-${String(index).padStart(2, '0')}`;",
    "[year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');",
    'Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());',
    at('src/i18n/dateDisplay.ts', 'new Intl.DateTimeFormat(locale, options);'),
    at('src/i18n/nested/display.ts', 'value.toLocaleDateString(locale);'),
  ],
  invalid: [
    invalid(zone, 'format'),
    invalid("new Intl.DateTimeFormat('ko-KR', { month: 'long' });", 'format'),
    invalid("Intl['DateTimeFormat']('ko-KR');", 'format'),
    invalid('new globalThis.Intl.DateTimeFormat();', 'format'),
    invalid('const { DateTimeFormat } = Intl;', 'format'),
    invalid('const Format = Intl.DateTimeFormat;\nnew Format();', 'format'),
    invalid('Intl.DateTimeFormat.supportedLocalesOf(language);', 'format'),
    invalid('value.toLocaleDateString();', 'format'),
    invalid("value?.toLocaleTimeString('ko-KR');", 'format'),
    invalid('new Date(savedAt).toLocaleString();', 'format'),
    invalid('const at = new Date(savedAt);\nat.toLocaleString();', 'format'),
    invalid('function show(at: Date) { return at.toLocaleString(); }', 'format'),
    invalid('const show = (at: Date | undefined) => at?.toLocaleString();', 'format'),
    invalid('(at ?? new Date()).toLocaleString();', 'format'),
    invalid('Date.prototype.toLocaleString.call(at);', 'format'),
    invalid("record.savedAt.toLocaleString('ko-KR', { month: 'long' });", 'format'),
    invalid(
      "const options = { timeZone } as const;\nat.toLocaleString('ko-KR', options);",
      'format',
    ),
    invalid(key, 'key'),
    invalid(
      "const year = date.getUTCFullYear();\nconst month = String(date.getUTCMonth() + 1).padStart(2, '0');\nconst day = String(date.getUTCDate()).padStart(2, '0');\n[year, month, day].join('-');",
      'key',
    ),
    invalid(
      "[date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');",
      'key',
    ),
    invalid(
      "function two(value) { return String(value).padStart(2, '0'); }\ndate.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());",
      'key',
    ),
    invalid(
      "`day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T00:00`;",
      'key',
    ),
    // The formatting folder does not own date keys, and its name elsewhere owns nothing.
    { ...at('src/i18n/dateDisplay.ts', key), errors: [{ messageId: 'key' }] },
    { ...at('src/diet/i18n/display.ts', zone), errors: [{ messageId: 'format' }] },
  ],
});
