import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import { selectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { Mounted, setup } from './testSupport/summaryRecovery';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const copy = '요약을 다시 저장하지 못했어요.';

function ConversationSummary({ store }: { store: ConversationSessions }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const message = snapshot.sessions
    .find(item => item.id === snapshot.activeId)
    ?.messages.slice()
    .reverse()
    .find(item => item.healthSummary);
  return message ? (
    <ConversationMessage
      message={message}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />
  ) : null;
}

test.each(['widget', 'conversation'] as const)(
  '%s shows one explicit retry failure and keeps the previous SQLite summary',
  async route => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-summary-retry-'));
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const { f, store, services, props, append } = await setup(
      join(dir, 'summary.sqlite'),
    );
    const send = async () => {
      const id = store.getSnapshot().activeId;
      expect(
        selectConversationChoice(store, 'health-summary', () => true),
      ).toBe(true);
      const selected = store.getSnapshot().sessions.find(s => s.id === id)!;
      await store.sendQuickPrompt(
        id,
        selected.entryPrompt!,
        entryIntentSender(store, id, services.sendRagMessage),
      );
    };
    try {
      await send();
      const before = await f.storage.list();
      expect(before).toHaveLength(1);
      await f.database.execute(`CREATE TRIGGER deny_synthetic_summary_save
        BEFORE INSERT ON symptom_summary_runs BEGIN
        SELECT RAISE(ABORT, 'Synthetic summary write failure');
        END`);
      await send();
      const view = await render(
        route === 'widget' ? (
          <Mounted {...props} />
        ) : (
          <ConversationSummary store={store} />
        ),
      );
      try {
        const button =
          route === 'widget'
            ? 'overview-artifact-health-summary-retry-save'
            : 'health-summary-retry';
        const current =
          route === 'widget'
            ? 'overview-artifact-health-summary-unsaved'
            : 'health-summary-save-status';
        expect(await screen.findByTestId(button)).toBeEnabled();
        expect(screen.getByTestId(current)).toHaveTextContent(
          /저장하지 못했어요\.$/,
        );
        expect(screen.queryByText(copy)).toBeNull();

        for (const attempt of [3, 4]) {
          await fireEvent.press(screen.getByTestId(button));
          expect(await screen.findByText(copy)).toBeVisible();
          expect(screen.getAllByText(copy)).toHaveLength(1);
          await waitFor(() => expect(screen.getByTestId(button)).toBeEnabled());
          expect(append).toHaveBeenCalledTimes(attempt);
          expect(screen.getByTestId(current)).toHaveTextContent(
            /저장하지 못했어요\.$/,
          );
          expect(await f.storage.list()).toEqual(before);
        }

        await f.database.execute('DROP TRIGGER deny_synthetic_summary_save');
        await act(async () => {
          await fireEvent.press(screen.getByTestId(button));
        });
        await waitFor(() => expect(screen.queryByTestId(button)).toBeNull());
        expect(screen.queryByText(copy)).toBeNull();
        expect(await f.storage.list()).toHaveLength(2);
        expect(append).toHaveBeenCalledTimes(5);
        expect(f.synthesize).toHaveBeenCalledTimes(2);
      } finally {
        await view.unmount();
      }
    } finally {
      store.dispose();
      f.close();
      AppState.currentState = phase;
      rmSync(dir, { recursive: true, force: false });
    }
  },
);
