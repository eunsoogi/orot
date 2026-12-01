import { Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { selectConversationChoice } from '../selectConversationChoice';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import type { ConversationScreenProps } from '../ConversationScreenProps';

test.each(['still-selected', 'replaced'] as const)(
  'confirmed restart is bound to the exact interrupted Visit shortcut (%s)',
  async owner => {
    const connection = openSqliteTestDatabase(':memory:');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await runMigrations(connection.database);
    const storage = createConversationArtifactStorage(connection.database);
    let receive!: (event: ConversationExecutionEvent) => void;
    let leaseId = '';
    let phase: 'active' | 'background' = 'active';
    let finish!: () => void;
    const held = new Promise<void>(resolve => {
      finish = resolve;
    });
    const prepare: jest.MockedFunction<
      NonNullable<ConversationScreenProps['prepareVisitQuestions']>
    > = jest.fn();
    prepare.mockImplementationOnce(async (_question, _history, signal) => {
      await held;
      expect(signal?.aborted).toBe(true);
      return { status: 'failure', kind: 'cancelled' };
    });
    prepare.mockResolvedValue({ status: 'no_evidence' });
    const generic = jest.fn(async () => ({ status: 'no_evidence' as const }));
    let store!: ReturnType<typeof useConversationSessions>;
    function Mounted() {
      store = useConversationSessions();
      return (
        <ConversationScreen
          onBack={() => {}}
          onOpenSource={() => {}}
          onSend={generic}
          prepareVisitQuestions={prepare}
          retainedActions={{
            visitQuestions: () => {
              expect(
                selectConversationChoice(store, 'visit-questions', () => true),
              ).toBe(true);
            },
          }}
        />
      );
    }
    const view = await render(
      <ConversationSessionsProvider
        options={{
          retention: createConversationSessionRetention({
            openStorage: async () => storage,
            now: () => '2026-11-29T00:00:00.000Z',
            createId: (() => {
              let value = 0;
              return () => `visit-retry-${++value}`;
            })(),
          }),
          execution: {
            bridgeAvailable: true,
            currentPhase: () => phase,
            begin: async id => {
              leaseId = id;
              return true;
            },
            end: jest.fn(),
            isActive: async () => true,
            protectedDataAvailable: async () => true,
            subscribe: listener => {
              receive = listener;
              return () => {};
            },
          },
        }}
      >
        <Mounted />
      </ConversationSessionsProvider>,
    );
    try {
      await fireEvent.press(
        screen.getByTestId('conversation-open-visit-questions'),
      );
      await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
      expect(prepare.mock.calls[0]?.[4]?.intent).toBe('visit-questions');
      await act(async () => {
        phase = 'background';
        receive({ kind: 'phase' });
        receive({ kind: 'expired', requestId: leaseId });
        finish();
        phase = 'active';
        receive({ kind: 'foreground' });
      });
      await fireEvent.press(await screen.findByText('다시 요청'));
      const buttons = alert.mock.calls.at(-1)?.[2];
      const retry = buttons?.find(
        button => button.text === '다시 요청',
      )?.onPress;
      expect(retry).toBeDefined();
      if (owner === 'replaced')
        await act(() => {
          expect(
            selectConversationChoice(store, 'health-summary', () => true),
          ).toBe(true);
        });
      await act(async () => {
        retry?.();
        retry?.();
      });
      if (owner === 'still-selected') {
        await waitFor(() =>
          expect(prepare.mock.calls.length + generic.mock.calls.length).toBe(2),
        );
        expect(generic).not.toHaveBeenCalled();
        expect(prepare.mock.calls[1]?.[4]).toBe(prepare.mock.calls[0]?.[4]);
        expect(prepare.mock.calls[1]?.[0]).toBe(prepare.mock.calls[0]?.[0]);
        expect(prepare.mock.calls[1]?.[3]?.retentionRequestId).toEqual(
          expect.any(String),
        );
        expect(prepare.mock.calls[1]?.[3]?.retentionRequestId).not.toBe(
          prepare.mock.calls[0]?.[3]?.retentionRequestId,
        );
      } else {
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(generic).not.toHaveBeenCalled();
        expect(store.getSnapshot().sessions[0]?.busy).toBe(false);
      }
    } finally {
      finish();
      await view.unmount();
      alert.mockRestore();
      connection.close();
    }
  },
);
