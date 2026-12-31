import type { SqlDatabase } from '@orot/storage';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import * as secureDatabase from '../../storage/secureDatabase';
import {
  ConversationChangeRows,
  OpenChangedItemContext,
} from '../ConversationChangeRows';
import { ConversationChangesProvider } from '../ConversationChangesProvider';
import { settle } from './leaveWhileRemembering';

/** Every status line with the names of its buttons, oldest first. */
export const shownLines = () =>
  screen.queryAllByTestId('conversation-change').map(line =>
    within(line)
      .getAllByText(/\S/)
      .map(text => [text.props.children].flat().join(''))
      .join(' | '),
  );

/** Draws the status lines of these answers from the store, as an app that has
 * just started does. Needs a mock of the secure database. */
export async function shownChangeLines(
  database: SqlDatabase,
  requestIds: readonly string[],
  /** Opens the item of a line, on a screen that can. */
  open?: jest.Mock,
) {
  jest
    .spyOn(secureDatabase, 'openLocalAgentMemoryDatabase')
    .mockResolvedValue(database);
  const answers = (ids: readonly string[]) => (
    <OpenChangedItemContext.Provider value={open}>
      <ConversationChangesProvider requestIds={ids}>
        {ids.map(id => (
          <ConversationChangeRows key={id} requestId={id} />
        ))}
      </ConversationChangesProvider>
    </OpenChangedItemContext.Provider>
  );
  const view = await render(answers(requestIds));
  await settle();
  return {
    lines: shownLines,
    async press(name: string) {
      await fireEvent.press(view.getByRole('button', { name }));
      await settle();
    },
    /** The person opens another conversation, with these answers. */
    async show(ids: readonly string[]) {
      await view.rerender(answers(ids));
      await settle();
    },
    close: () => view.unmount(),
  };
}
