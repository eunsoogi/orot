// Shared setup for the date-selection caller tests. It lets each test pick
// the app language and the system language independently and reads the
// request a caller sends to the native sheet. All values are synthetic.
import { fireEvent, screen } from '@testing-library/react-native';

// The app ships only Korean copy today. The English case stands in for a
// future English app language: it changes only what the app language decides.
const englishCopy: Record<string, string> = {
  'dateSelection.referenceDate': 'Reference date',
  'dateSelection.cancel': 'Cancel',
  'dateSelection.done': 'Done',
  'dateSelection.preserveOriginal': 'The existing date is kept.',
  'dateSelection.invalidTitle': 'This date is unavailable',
  'dateSelection.invalidMessage': 'Choose another date.',
  'dateSelection.confirm': 'OK',
  'dateSelection.previousMonth': 'Previous month',
  'dateSelection.nextMonth': 'Next month',
  'dateSelection.chooseMonthYear': 'Choose month and year',
  'dateSelection.expanded': 'Expanded',
  'dateSelection.collapsed': 'Collapsed',
  'dateSelection.today': 'Today',
  'dateSelection.monthColumn': 'Month',
  'dateSelection.yearColumn': 'Year',
};
const state = { appEnglish: false };

/** Module factory for `jest.mock('../../i18n', ...)`. */
export function mockAppLanguageI18n(actual: {
  appLocaleTag: () => string;
  t: (key: string, ...args: unknown[]) => string;
}) {
  return {
    ...actual,
    appLocaleTag: jest.fn(() =>
      state.appEnglish ? 'en-US' : actual.appLocaleTag(),
    ),
    t: jest.fn((key: string, ...args: unknown[]) =>
      state.appEnglish && key in englishCopy
        ? englishCopy[key]
        : actual.t(key, ...args),
    ),
  };
}

export const languages = [
  {
    name: 'Korean app on an English system',
    appEnglish: false,
    system: 'en-US',
    locale: 'ko-KR',
    copy: {
      title: '기준일',
      cancel: '취소',
      done: '완료',
      confirm: '확인',
      previousMonth: '이전 달',
      nextMonth: '다음 달',
      chooseMonthYear: '월과 연도 선택',
      expanded: '펼쳐짐',
      collapsed: '접힘',
      today: '오늘',
      monthColumn: '월',
      yearColumn: '연도',
    },
  },
  {
    name: 'English app on a Korean system',
    appEnglish: true,
    system: 'ko-KR',
    locale: 'en-US',
    copy: {
      title: 'Reference date',
      cancel: 'Cancel',
      done: 'Done',
      confirm: 'OK',
      previousMonth: 'Previous month',
      nextMonth: 'Next month',
      chooseMonthYear: 'Choose month and year',
      expanded: 'Expanded',
      collapsed: 'Collapsed',
      today: 'Today',
      monthColumn: 'Month',
      yearColumn: 'Year',
    },
  },
] as const;

export type Language = (typeof languages)[number];

export function useLanguages(language: Language) {
  state.appEnglish = language.appEnglish;
  const original = Intl.DateTimeFormat.prototype.resolvedOptions;
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...original.call(this), locale: language.system };
    });
}

export function resetLanguages() {
  state.appEnglish = false;
  jest.restoreAllMocks();
}

const anchor = () =>
  screen.getAllByTestId('date-selection-sheet-anchor', {
    includeHiddenElements: true,
  })[0]!;
export const sent = () => anchor().props.request;
export const deliver = (nativeEvent: { date?: string; error?: string }) =>
  fireEvent(anchor(), 'result', {
    nativeEvent: { ...nativeEvent, id: anchor().props.request.id },
  });

export function expectLanguage(
  language: Language,
  title: string = language.copy.title,
) {
  expect(sent()).toMatchObject({
    locale: language.locale,
    copy: { ...language.copy, title },
  });
}
