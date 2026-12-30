import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { activeSessionExecution } from './continuousSessionFixture';
import { conversationInApp } from './conversationInApp';
import { settle } from './leaveWhileRemembering';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

type InApp = Parameters<typeof conversationInApp>[1];

/** Needs the `memoryDatabase` mock. A person who tells the app things on its own Conversation screen, or says
 * them. Only the model is synthetic. */
export async function tellInApp(
  providerId: string,
  input: Pick<InApp, 'model'> & Partial<InApp> & { readonly spoken?: boolean },
) {
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(activeSessionExecution());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const open = jest.fn();
  const f = await conversationInApp(providerId, {
    automatic: true,
    execution: () => activeSessionExecution(),
    onOpenChangedItem: open,
    ...input,
  });
  // The status lines are read from the app's own database.
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  await f.ready();
  return {
    ...f,
    alert,
    open,
    /** Sends one message and waits until its answer and its changes are done. */
    async tell(words: string) {
      const before = f.session().messages.length;
      if (input.spoken)
        await act(async () => {
          f.say(words).catch(() => undefined);
        });
      else await submit(words);
      await waitFor(() => {
        expect(f.session().busy).toBe(false);
        expect(f.session().messages.length).toBeGreaterThan(before + 1);
      });
      await act(async () => {
        await Promise.all(f.settlements);
      });
      await settle();
    },
    /** Every status line with the names of its buttons, oldest first. */
    lines: () =>
      screen.queryAllByTestId('conversation-change').map(line =>
        within(line)
          .getAllByText(/\S/)
          .map(text => [text.props.children].flat().join(''))
          .join(' | '),
      ),
    /** Presses the newest button with this name. */
    async press(name: string) {
      await fireEvent.press(screen.getAllByRole('button', { name }).at(-1)!);
      await settle();
    },
  };
}
