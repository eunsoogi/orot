// Every monthly date input opens the one shared date-selection sheet. These
// host tests read the request each caller sends to the native sheet (range,
// initial day, title and copy, display language) and replay native results to
// check each screen's own contract. All dates are synthetic.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as i18n from '../../i18n';
import { ManualHistoryDateControls } from '../../manualHistory/ManualHistoryDateControls';
import { MedicalDocumentExamDateControl } from '../../medicalDocuments/MedicalDocumentExamDateControl';
import { ConversationA2UITemporaryDate } from '../../ragConversation/ConversationA2UITemporaryDate';
import { ConversationA2UITemporaryDateTime } from '../../ragConversation/ConversationA2UITemporaryDateTime';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = jest.requireActual('react-native');
  return { __esModule: true, default: View };
});

// The app ships only Korean copy today. The English case stands in for a
// future English app language: it changes only what the app language decides.
const mockEnglishCopy: Record<string, string> = {
  'dateSelection.referenceDate': 'Reference date',
  'dateSelection.cancel': 'Cancel',
  'dateSelection.done': 'Done',
  'dateSelection.preserveOriginal': 'The existing date is kept.',
  'dateSelection.invalidTitle': 'This date is unavailable',
  'dateSelection.invalidMessage': 'Choose another date.',
  'dateSelection.confirm': 'OK',
};
let mockAppEnglish = false;
jest.mock('../../i18n', () => {
  const actual = jest.requireActual('../../i18n');
  return {
    ...actual,
    appLocaleTag: jest.fn(() =>
      mockAppEnglish ? 'en-US' : actual.appLocaleTag(),
    ),
    t: jest.fn((key: string, ...args: unknown[]) =>
      mockAppEnglish && key in mockEnglishCopy
        ? mockEnglishCopy[key]
        : actual.t(key, ...args),
    ),
  };
});

const languages = [
  {
    name: 'Korean app on an English system',
    mockAppEnglish: false,
    system: 'en-US',
    locale: 'ko-KR',
    copy: {
      title: '기준일',
      cancel: '취소',
      done: '완료',
      confirm: '확인',
    },
  },
  {
    name: 'English app on a Korean system',
    mockAppEnglish: true,
    system: 'ko-KR',
    locale: 'en-US',
    copy: {
      title: 'Reference date',
      cancel: 'Cancel',
      done: 'Done',
      confirm: 'OK',
    },
  },
] as const;

type Language = (typeof languages)[number];

function useSystemLanguage(language: Language) {
  mockAppEnglish = language.mockAppEnglish;
  const original = Intl.DateTimeFormat.prototype.resolvedOptions;
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...original.call(this), locale: language.system };
    });
}

afterEach(() => {
  mockAppEnglish = false;
  jest.restoreAllMocks();
});

const anchor = (index = 0) =>
  screen.getAllByTestId('date-selection-sheet-anchor', {
    includeHiddenElements: true,
  })[index]!;
const sent = (index = 0) => anchor(index).props.request;
const deliver = (nativeEvent: { date?: string; error?: string }, index = 0) =>
  fireEvent(anchor(index), 'result', { nativeEvent });

function expectLanguage(
  language: Language,
  title: string = language.copy.title,
) {
  expect(sent()).toMatchObject({
    locale: language.locale,
    copy: { ...language.copy, title },
  });
}

describe.each(languages)('$name', language => {
  beforeEach(() => useSystemLanguage(language));

  test('the system language never decides the sheet language', () => {
    expect(i18n.resolveLanguage(language.system)).toBe('ko');
    expect(i18n.appLocaleTag()).toBe(language.locale);
  });

  test('manual history keeps its unbounded reference date and Cancel contract', async () => {
    const change = jest.fn();
    await render(
      <ManualHistoryDateControls
        disabled={false}
        dateUnknown={false}
        effectiveDate="2024-02-09"
        inline={false}
        onEffectiveDateChange={change}
        onToggleDateKnowledge={jest.fn()}
      />,
    );
    await fireEvent.press(
      screen.getByTestId('manual-history-open-date-picker'),
    );
    expect(sent()).toMatchObject({ id: 1, date: '2024-02-09' });
    expect(sent().minimum).toBeUndefined();
    expect(sent().maximum).toBeUndefined();
    expect(sent().initial).toBeUndefined();
    expectLanguage(language);
    await deliver({});
    expect(change).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('manual-history-open-date-picker'),
    );
    await deliver({ date: '2024-02-11' });
    expect(change).toHaveBeenCalledWith('2024-02-11');
  });

  test('a medical document exam date saves only a Done result', async () => {
    const setExamDate = jest.fn(() => new Promise<never>(() => {}));
    await render(
      <MedicalDocumentExamDateControl
        sourceId="synthetic-source"
        setExamDate={setExamDate}
        timeZone={() => 'Asia/Seoul'}
      />,
    );
    await fireEvent.press(
      screen.getByTestId('medical-document-exam-date-choose'),
    );
    expect(sent()).toMatchObject({ id: 1, date: '' });
    expect(sent().minimum).toBeUndefined();
    expectLanguage(language);
    await deliver({});
    expect(setExamDate).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('medical-document-exam-date-choose'),
    );
    await deliver({ date: '2035-06-04' });
    expect(setExamDate).toHaveBeenCalledWith(
      'synthetic-source',
      '2035-06-04',
      'Asia/Seoul',
    );
  });

  test('a conversation date draft opens on its first allowed day and stays in bounds', async () => {
    let current = true;
    await render(
      <ConversationA2UITemporaryDate
        label="가상 독서일"
        min="2035-06-01"
        max="2035-06-07"
        current={() => current}
      />,
    );
    const opener = () =>
      screen.getByTestId('conversation-a2ui-local-date-opener');
    expect(opener()).toHaveTextContent(
      i18n.t('ragConversation.a2ui.chooseDate'),
    );
    await fireEvent.press(opener());
    expect(opener().props.accessibilityState).toMatchObject({
      expanded: true,
    });
    expect(sent()).toMatchObject({
      date: '',
      initial: '2035-06-01',
      minimum: '2035-06-01',
      maximum: '2035-06-07',
    });
    expectLanguage(language, '가상 독서일');
    // A result outside the bounds or a dismissal leaves the draft blank.
    await deliver({ date: '2035-06-08' });
    expect(opener()).toHaveTextContent(
      i18n.t('ragConversation.a2ui.chooseDate'),
    );
    expect(opener().props.accessibilityState).toMatchObject({
      expanded: false,
    });
    await fireEvent.press(opener());
    await deliver({});
    expect(opener()).toHaveTextContent(
      i18n.t('ragConversation.a2ui.chooseDate'),
    );
    await fireEvent.press(opener());
    await deliver({ date: '2035-06-04' });
    expect(opener()).toHaveTextContent('2035-06-04');
    expect(opener()).toHaveProp(
      'accessibilityLabel',
      '가상 독서일, 2035-06-04',
    );
    // Reopening treats the draft as the existing value; a retired owner cannot write.
    await fireEvent.press(opener());
    expect(sent()).toMatchObject({ date: '2035-06-04' });
    current = false;
    await deliver({ date: '2035-06-05' });
    expect(opener()).toHaveTextContent('2035-06-04');
  });

  test('a conversation date and time edits the day in the shared sheet and keeps the time wheel and confirmation', async () => {
    const min = new Date(2035, 5, 1, 10, 0).getTime();
    const max = new Date(2035, 5, 7, 1, 0).getTime();
    await render(
      <ConversationA2UITemporaryDateTime
        label="가상 독서 일시"
        min={min}
        max={max}
        current={() => true}
      />,
    );
    await fireEvent.press(
      screen.getAllByRole('button', { name: /가상 독서 일시, / })[0],
    );
    const wheel = () =>
      screen.getByTestId('conversation-a2ui-local-datetime-time-picker');
    expect(wheel()).toHaveProp('mode', 'time');
    expect(wheel()).toHaveProp('locale', language.locale);
    expect(wheel()).toHaveProp('minimumDate', new Date(min));
    expect(wheel()).toHaveProp('maximumDate', new Date(max));
    expect(wheel()).toHaveProp('value', new Date(min));
    const day = () =>
      screen.getByTestId('conversation-a2ui-local-datetime-date');
    await fireEvent.press(day());
    expect(sent()).toMatchObject({
      date: '',
      initial: '2035-06-01',
      minimum: '2035-06-01',
      maximum: '2035-06-07',
    });
    expectLanguage(language, '가상 독서 일시');
    // The last day keeps 10:00, which is past the 01:00 bound, so it clamps.
    await deliver({ date: '2035-06-07' });
    expect(wheel()).toHaveProp('value', new Date(max));
    await fireEvent.press(day());
    await deliver({ date: '2035-06-04' });
    expect(wheel()).toHaveProp('value', new Date(2035, 5, 4, 1, 0));
    await fireEvent.press(day());
    await deliver({});
    expect(wheel()).toHaveProp('value', new Date(2035, 5, 4, 1, 0));
    // Nothing is stored until the existing confirmation button.
    expect(
      screen.getAllByRole('button', { name: /가상 독서 일시, / })[0],
    ).toHaveTextContent(i18n.t('ragConversation.a2ui.chooseDateTime'));
    await act(() =>
      fireEvent.press(
        screen.getByRole('button', {
          name: i18n.t('ragConversation.a2ui.confirmDateTime'),
        }),
      ),
    );
    expect(
      screen.getAllByRole('button', { name: /가상 독서 일시, / })[0],
    ).toHaveTextContent(
      new Date(2035, 5, 4, 1, 0).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    );
  });
});
