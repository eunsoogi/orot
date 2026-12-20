import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationHistoryScreen } from '../ConversationHistoryScreen';
import * as sessionsContext from '../ConversationSessionsContext';
import { createConversationSessions } from '../conversationSessions';
import {
  historyPagingOptions,
  historyRows as rows,
  scrollHistoryTo,
} from '../testSupport/historyPagingFixture';

test('History shows the full count, reads later pages near the end, and keeps shown rows in place', async () => {
  const { options, listSessions, readSavedHistoryDisplay } =
    historyPagingOptions();
  const store = createConversationSessions(options);
  const hook = jest
    .spyOn(sessionsContext, 'useConversationSessions')
    .mockReturnValue(store);
  try {
    await render(<ConversationHistoryScreen onBack={jest.fn()} />);
    await waitFor(() => expect(rows()).toHaveLength(51));
    // The draft plus every saved conversation, as when all were attached.
    expect(
      screen.getByTestId('conversation-history-count').props.children,
    ).toBe('121개의 대화');
    const shown = rows().map(row => [row.id, row.title, row.time, row.section]);
    const shownRows = rows();
    const nativeList = screen.getByTestId('conversation-history-list');
    const page = screen.getByTestId('conversation-history-page');
    // Far from the end: no further read.
    await fireEvent(page, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
    });
    await fireEvent(page, 'contentSizeChange', 400, 4000);
    expect(listSessions).toHaveBeenCalledTimes(1);
    await scrollHistoryTo(2600);
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(listSessions).toHaveBeenCalledTimes(2);
    // iOS keeps one native table; each shown row keeps its id (the cell's
    // identifier), title and time (its spoken label) and selection trait.
    expect(screen.getByTestId('conversation-history-list')).toBe(nativeList);
    expect(rows().slice(0, shownRows.length)).toEqual(shownRows);
    expect(
      rows()
        .slice(0, shown.length)
        .map(row => [row.id, row.title, row.time, row.section]),
    ).toEqual(shown);
    expect(
      screen.getByTestId('conversation-history-count').props.children,
    ).toBe('121개의 대화');
    expect(readSavedHistoryDisplay).not.toHaveBeenCalled();
  } finally {
    hook.mockRestore();
    store.dispose();
  }
});
