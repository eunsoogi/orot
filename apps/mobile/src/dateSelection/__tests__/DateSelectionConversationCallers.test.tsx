// Conversation date drafts: date only, and the day part of date and time.
// These host tests read the request each caller sends to the shared native
// date sheet (range, initial day, title and copy, display language) and
// replay native results to check the screen's own contract. Synthetic dates.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationA2UITemporaryDate } from '../../ragConversation/ConversationA2UITemporaryDate';
import { ConversationA2UITemporaryDateTime } from '../../ragConversation/ConversationA2UITemporaryDateTime';
import * as i18n from '../../i18n';
import { appRadii } from '../../layout/appRadii';
import {
  deliver,
  expectLanguage,
  languages,
  resetLanguages,
  sent,
  useLanguages,
} from '../testSupport/dateSelectionLanguages';

jest.mock('../../i18n', () =>
  jest
    .requireActual('../testSupport/dateSelectionLanguages')
    .mockAppLanguageI18n(jest.requireActual('../../i18n')),
);
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = jest.requireActual('react-native');
  return { __esModule: true, default: View };
});

afterEach(resetLanguages);

describe.each(languages)('$name', language => {
  beforeEach(() => useLanguages(language));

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
    expect(opener()).toHaveStyle({
      borderRadius: appRadii.full,
      minHeight: 44,
    });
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
    expect(day()).toHaveStyle({ borderRadius: appRadii.full, minHeight: 44 });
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
