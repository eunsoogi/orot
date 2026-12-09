import {
  appLocaleTag,
  formatDate,
  resolveLanguage,
  supportedLanguages,
  t,
} from '..';
import { getRagConversationCopy } from '../../ragConversation/copy';
import { ragConversationKo } from '../ragConversation';

// Copy getters call t() for every string on every render. While the app ships
// one catalog, a copy lookup must not construct an Intl formatter to read the
// device locale; explicit locale resolution and date formatting still do.
function countDateTimeFormats() {
  const Original = Intl.DateTimeFormat;
  return jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(
      (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) =>
        new Original(...args),
    );
}

afterEach(() => jest.restoreAllMocks());

test('copy lookups and the app locale tag do not read the device locale', () => {
  const formats = countDateTimeFormats();
  expect(supportedLanguages).toEqual(['ko']);
  expect(t('ragConversation.title')).toBe(
    ragConversationKo['ragConversation.title'],
  );
  expect(t('ragConversation.tool.resultCount', { count: 3 })).toBe(
    '참고 자료 3개',
  );
  expect(appLocaleTag()).toBe('ko-KR');
  const copy = getRagConversationCopy();
  expect(copy.send).toBe(ragConversationKo['ragConversation.send']);
  expect(formats).not.toHaveBeenCalled();
});

test.each(['ko-KR', 'en-US', 'ja-JP'])(
  'copy for a %s device stays on the shipped catalog',
  deviceLocale => {
    const options = new Intl.DateTimeFormat().resolvedOptions();
    jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...options, locale: deviceLocale });
    expect(resolveLanguage()).toBe('ko');
    expect(resolveLanguage(deviceLocale)).toBe('ko');
    expect(t('ragConversation.send')).toBe(
      ragConversationKo['ragConversation.send'],
    );
    expect(appLocaleTag()).toBe('ko-KR');
  },
);

test('resolving without an explicit locale still reads the device locale', () => {
  const resolved = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
  expect(resolveLanguage()).toBe('ko');
  expect(resolved).toHaveBeenCalledTimes(1);
});

test('a second registered language makes every copy lookup read the device locale again', () => {
  let i18n: typeof import('..') | undefined;
  jest.isolateModules(() => {
    i18n = require('..') as typeof import('..');
  });
  // Only this isolated module copy sees the extra catalog entry.
  (i18n!.supportedLanguages as unknown as string[]).push('en');
  const resolved = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
  expect(i18n!.t('ragConversation.send')).toBe(
    ragConversationKo['ragConversation.send'],
  );
  expect(i18n!.t('ragConversation.send')).toBe(
    ragConversationKo['ragConversation.send'],
  );
  expect(i18n!.appLocaleTag()).toBe('ko-KR');
  // Neither a fixed default nor a value remembered from module load.
  expect(resolved).toHaveBeenCalledTimes(3);
  expect(supportedLanguages).toEqual(['ko']);
});

test('date formatting keeps the app locale tag', () => {
  const formats = countDateTimeFormats();
  formatDate(new Date(Date.UTC(2026, 0, 2, 3)));
  expect(formats).toHaveBeenCalledTimes(1);
  expect(formats.mock.calls[0]?.[0]).toBe('ko-KR');
});
