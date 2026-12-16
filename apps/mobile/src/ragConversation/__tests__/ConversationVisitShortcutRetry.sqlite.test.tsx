import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { AccessibilityInfo, Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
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
import { t } from '../../i18n';

test.each([
  'still-selected',
  'foreground-lease-revoked',
  'replaced',
  'storage-blocked',
  'session-replaced-after-storage-blocked',
  'stopped-while-opening',
] as const)(
  'confirmed restart is bound to the exact interrupted Visit shortcut (%s)',
  async owner => {
    const connection = openSqliteTestDatabase(':memory:');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    // Use the supported reduced-motion path for host visibility of the stopped row.
    const motion =
      owner === 'stopped-while-opening'
        ? jest
            .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
            .mockResolvedValue(true)
        : undefined;
    await prepareBorrowedDatabase(connection.database);
    const storage = createConversationArtifactStorage(connection.database);
    let receive!: (event: ConversationExecutionEvent) => void;
    let leaseId = '';
    let revokedLease = '';
    let phase: 'active' | 'background' = 'active';
    const openStorage = jest.fn(async () => storage);
    const lateError = new Error('Synthetic retry storage unavailable');
    let rejectOpening: ((error: Error) => void) | undefined;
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
            openStorage,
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
            isActive: async id => id !== revokedLease,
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
      // The simulator releases this execution lease and queries SQLite using the durable ID.
      const requestId = prepare.mock.calls[0]?.[3]?.retentionRequestId;
      const sessionId = store.getSnapshot().activeId;
      expect(requestId).toEqual(expect.any(String));
      expect(leaseId).toBe(`${requestId}:lease:${sessionId}:1`);
      await act(async () => {
        phase = 'background';
        receive({ kind: 'phase' });
        // A controlled release leaves foreground reconciliation to detect ownership loss.
        if (owner === 'foreground-lease-revoked') revokedLease = leaseId;
        else receive({ kind: 'expired', requestId: leaseId });
        phase = 'active';
        receive({ kind: 'foreground' });
      });
      await waitFor(() =>
        expect(prepare.mock.calls[0]?.[2]?.aborted).toBe(true),
      );
      await act(async () => finish());
      async function confirmRestart() {
        await fireEvent.press(await screen.findByText('다시 요청'));
        const buttons = alert.mock.calls.at(-1)?.[2];
        const confirm = buttons?.find(
          button => button.text === '다시 요청',
        )?.onPress;
        expect(confirm).toBeDefined();
        return confirm;
      }
      let retry = await confirmRestart();
      const current = () => store.getSnapshot().sessions[0];
      if (owner === 'stopped-while-opening') {
        const interruptedId = current()?.messages.at(-1)?.id;
        openStorage.mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectOpening = reject;
            }),
        );
        await act(async () => retry?.());
        await waitFor(() =>
          expect(rejectOpening).toEqual(expect.any(Function)),
        );
        const retryId = current()?.pendingMessage?.id;
        expect(retryId).toEqual(expect.any(Number));
        expect(retryId).not.toBe(interruptedId);
        // Stop the retry through the composer while protected storage still owns the deferred read.
        await fireEvent(
          screen.getByTestId('rag-conversation-cancel'),
          'composerPress',
        );
        const stopped = current();
        expect(stopped).toMatchObject({
          busy: false,
          error: '',
          pendingMessage: null,
        });
        expect(stopped?.messages.at(-1)).toMatchObject({
          id: retryId,
          incomplete: true,
          activity: t('ragConversation.progressCancelled'),
        });
        expect(
          screen.getByText(t('ragConversation.progressCancelled')),
        ).toBeVisible();
        await act(async () => rejectOpening?.(lateError));
        expect(current()).toBe(stopped);
        expect(screen.queryByText('다시 요청')).toBeNull();
        expect(screen.queryByTestId('rag-conversation-error')).toBeNull();
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(generic).not.toHaveBeenCalled();
        return;
      }
      const sessionReplaced =
        owner === 'session-replaced-after-storage-blocked';
      if (owner === 'storage-blocked' || sessionReplaced) {
        const interrupted = current()?.messages.at(-1);
        const before = openStorage.mock.calls.length;
        openStorage.mockRejectedValueOnce(lateError);
        await act(async () => retry?.());
        await waitFor(() => expect(current()?.busy).toBe(false));
        expect(openStorage).toHaveBeenCalledTimes(before + 1);
        expect(current()?.error).toBeTruthy();
        expect(current()?.messages.at(-1)).toBe(interrupted);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(generic).not.toHaveBeenCalled();
        // A second confirmation belongs to the same interrupted shortcut after recovery.
        retry = await confirmRestart();
      }
      if (owner === 'replaced')
        await act(() => {
          expect(
            selectConversationChoice(store, 'health-summary', () => true),
          ).toBe(true);
        });
      if (sessionReplaced) {
        await act(() => {
          store.create();
        });
        expect(store.getSnapshot().activeId).not.toBe(sessionId);
      }
      await act(async () => {
        retry?.();
        retry?.();
      });
      if (owner !== 'replaced' && !sessionReplaced) {
        expect(store.getSnapshot().activeId).toBe(sessionId);
        await waitFor(() =>
          expect(prepare.mock.calls.length + generic.mock.calls.length).toBe(2),
        );
        expect(generic).not.toHaveBeenCalled();
        expect(prepare.mock.calls[1]?.[4]).toBe(prepare.mock.calls[0]?.[4]);
        expect(prepare.mock.calls[1]?.[0]).toBe(prepare.mock.calls[0]?.[0]);
        const retryRequest = prepare.mock.calls[1]?.[3]?.retentionRequestId;
        expect(retryRequest).toEqual(expect.any(String));
        expect(retryRequest).not.toBe(requestId);
        expect(leaseId).toBe(`${retryRequest}:lease:${sessionId}:1`);
      } else {
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(generic).not.toHaveBeenCalled();
        expect(store.getSnapshot().sessions[0]?.busy).toBe(false);
      }
    } finally {
      rejectOpening?.(lateError);
      finish();
      await view.unmount();
      alert.mockRestore();
      motion?.mockRestore();
      connection.close();
    }
  },
);
