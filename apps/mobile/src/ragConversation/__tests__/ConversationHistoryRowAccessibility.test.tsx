import { render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import * as sessionsContext from '../ConversationSessionsContext';
import { createConversationSessions } from '../conversationSessions';
import {
  historyPagingOptions,
  scrollHistoryTo,
  syntheticSavedSessions,
} from '../testSupport/historyPagingFixture';

/** The React row list. iOS hands rows to its native table, so this file loads
 * History on the other platform to inspect each row element directly. */
const rowButtons = () =>
  screen
    .getAllByRole('button')
    .filter(item =>
      item.props.accessibilityActions?.some(
        (action: { name: string }) => action.name === 'delete',
      ),
    );

// AC 9: rows announce what main announces (the title, a button, a delete
// action), and reading a later page appends rows without remaking shown ones.
test('History rows keep main’s accessibility and the same elements when the next page attaches', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const {
    ConversationHistoryScreen,
  }: typeof import('../ConversationHistoryScreen') = require('../ConversationHistoryScreen');
  const { options } = historyPagingOptions();
  const store = createConversationSessions(options);
  const hook = jest
    .spyOn(sessionsContext, 'useConversationSessions')
    .mockReturnValue(store);
  try {
    await render(<ConversationHistoryScreen onBack={jest.fn()} />);
    await waitFor(() => expect(rowButtons()).toHaveLength(51));
    const before = rowButtons();
    // Same label wording as main: the row title, a button with a delete action.
    before.forEach(item => {
      expect(item).toHaveTextContent(item.props.accessibilityLabel);
      expect(item.props.accessibilityRole).toBe('button');
      expect(item.props.accessibilityActions).toEqual([
        { name: 'delete', label: '삭제' },
      ]);
    });
    expect(before.map(item => item.props.accessibilityLabel)).toEqual([
      '새 대화',
      ...syntheticSavedSessions.slice(0, 50).map(session => session.title.text),
    ]);
    await scrollHistoryTo(2600);
    await waitFor(() => expect(rowButtons()).toHaveLength(101));
    const after = rowButtons();
    // Shown rows keep their key and element; the page only appends.
    after.slice(0, before.length).forEach((item, index) => {
      expect(item).toBe(before[index]);
      expect(item.parent?.parent).toBe(before[index].parent?.parent);
    });
  } finally {
    hook.mockRestore();
    store.dispose();
  }
});
