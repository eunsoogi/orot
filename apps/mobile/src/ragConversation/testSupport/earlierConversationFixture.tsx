import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createDailyReminderConversation } from '../../appointmentReminders/dailyReminderConversation';
import { parseDailyReminderEntry } from '../../appointmentReminders/dailyReminderDelivery';
import { createNavigationController } from '../../navigation/navigationController';
import { createReplyOpen } from '../../replyNotifications/replyOpen';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ConversationScreen } from '../ConversationScreen';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import type {
  ConversationSender,
  ConversationSessionOptions,
} from '../conversationSessionTypes';
import { allowWarmConversationSender } from '../warmConversationSender';

const at = '2026-11-16T00:00:00.000Z';
export const earlierQuestion = 'Synthetic earlier question';
export const earlierAnswer = 'Synthetic earlier answer';
export const currentQuestion = 'Synthetic current question';

/** Synthetic photo transport behind the app's own photo send. */
export function photoTransport(
  granted = true,
  options?: Parameters<typeof setupPhotoSend>[0],
) {
  const photo = setupPhotoSend(options);
  jest.mocked(ports.pick).mockResolvedValue(photo.input.jpegBase64);
  const live = { current: () => true, subscribe: () => () => {} };
  jest
    .mocked(ports.authorization)
    .mockResolvedValue({ selected: photo.input.selected, ...live });
  jest.mocked(ports.grant).mockResolvedValue(granted ? live : null);
  return photo.startPhotoResponse;
}

type Send = ConversationScreenProps['onSend'];
export type EarlierConversationEntry = 'reply' | 'daily-reminder';

/** Two stored conversations left by a model change, on one mounted Conversation
 * screen. Storage and notification entry are the app's own; only the model and
 * the photo transport are synthetic. */
export async function earlierConversationFixture(
  models: readonly [earlier: string, current: string] = ['a', 'b'],
  /** Replaces the synthetic selection, for example with the one of the app. */
  selection?: (
    storage: ReturnType<typeof createConversationArtifactStorage>,
    synthetic: NonNullable<ConversationSessionOptions['continuousSession']>,
  ) => Partial<ConversationSessionOptions>,
) {
  const f = await openMigratedConnection(openSqliteTestDatabase(':memory:'));
  const storage = createConversationArtifactStorage(f.database);
  let modelId = models[0];
  let counter = 0;
  let foreground = true;
  let revision = 1;
  const resolveModel = jest.fn(async () => modelId);
  const strict = jest.fn(async () => {
    throw new Error('Display history must not use the strict reader.');
  });
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => `extra-${++counter}`,
    now: () => at,
  });
  const continuousSession = async (signal: AbortSignal) => {
    const model = { providerId: 'synthetic', modelId: await resolveModel() };
    const id = `conversation-${++counter}`;
    return {
      model,
      ...(await storage.continuousSession(model, id, at, signal)),
    };
  };
  const store = createConversationSessions({
    useProtectedPromptHistory: true,
    continuousSession,
    retention,
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
      async () => storage,
    ),
    restoreSession: strict,
    restoreSessionPage: strict,
    writeDirectPhotoReply: storage.writeDirectPhotoReply,
    ...selection?.(storage, continuousSession),
  });
  const committing =
    (answer: string): ConversationSender =>
    async (question, _history, signal, observer) => {
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer,
          providerId: 'synthetic',
          modelId,
          sources: [],
          citations: [],
        },
        signal!,
      );
      return { status: 'answer', answer, citations: [] };
    };
  const send = jest.fn<ReturnType<Send>, Parameters<Send>>(
    (question, history, signal, observer) =>
      committing('Synthetic new answer')(question, history, signal, observer),
  );
  const activeId = () => store.getSnapshot().activeId;
  const session = (id = activeId()) =>
    store.getSnapshot().sessions.find(item => item.id === id)!;

  await store.synchronizeModel();
  const earlier = activeId();
  store.setDraft(earlier, earlierQuestion);
  await store.send(earlier, committing(earlierAnswer));
  modelId = models[1];
  await store.synchronizeModel(true);
  const current = activeId();
  store.setDraft(current, currentQuestion);
  await store.send(current, committing('Synthetic current answer'));
  const lease = (id: number) => retention.activeLease(id)!;

  const controller = createNavigationController<AppNavigationRoute>(
    'conversation-follow-up',
  );
  controller.registerLeaveGuard(
    controller.getSnapshot().currentRoute.key,
    async () => true,
  );
  const openers = {
    reply: () =>
      createReplyOpen({
        controller,
        sessions: store,
        retention,
        read: async () => ({ createdAt: at }),
        canEnter: () => true,
        confirm: async () => 'approved',
      })({
        requestId: 'synthetic-reply',
        sessionId: lease(earlier).id,
        sessionVersion: lease(earlier).version,
        messageId: session(earlier).messages.find(
          message => message.role === 'assistant',
        )!.retainedTurnId!,
      }),
    'daily-reminder': () =>
      createDailyReminderConversation({
        controller,
        sessions: store,
        retention,
        confirm: async () => 'approved',
        openRoot: () => true,
      })({
        ...parseDailyReminderEntry(
          { kind: 'daily_report', deliveryTimestamp: '1700000000' },
          'Asia/Seoul',
        )!,
        conversationOwner: { ...lease(earlier), createdAt: at },
      }),
  };
  const isEntryCurrent = Object.assign(() => foreground, {
    routeOwnsDraft: () => true,
  });
  const rowsOf = async (table: string, id: number, column = 'session_id') =>
    (
      await f.database.execute(`SELECT * FROM ${table} WHERE ${column} = ?`, [
        lease(id).id,
      ])
    ).rows
      .map(row => JSON.stringify(row))
      .sort()
      .map(row => JSON.parse(row) as Record<string, unknown>);
  return {
    store,
    send,
    earlier,
    current,
    session,
    activeId,
    storage,
    resolveModel,
    committing,
    /** Another model is selected without the screen having confirmed it yet. */
    chooseModel(value: string) {
      modelId = value;
    },
    /** The selection number that the app gives its screens after a change. */
    nextRevision() {
      revision++;
    },
    /** The next lookup of the selected model fails until this is undone. */
    failModel: () =>
      resolveModel.mockRejectedValue(new Error('Synthetic lookup failure')),
    restoreModel: () => resolveModel.mockImplementation(async () => modelId),
    openEarlier: (entry: EarlierConversationEntry) =>
      act(async () => {
        expect(await openers[entry]()).toBe('opened');
      }),
    /** App switcher, background or lock: the route stays, the action authority goes. */
    setForeground(value: boolean) {
      foreground = value;
    },
    questions: async (id: number) =>
      (await rowsOf('conversation_requests', id))
        .map(row => row.question)
        .sort(),
    /** Every stored row of one conversation, whichever table owns it. Which
     * conversation is selected for a model is not part of any of them. */
    async stored(
      id: number,
    ): Promise<Record<string, Record<string, unknown>[]>> {
      const tables = (
        await f.database.execute(
          "SELECT m.name AS name, p.name AS key FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND p.name = 'session_id' AND m.name != 'conversation_active_model'",
        )
      ).rows as { name: string }[];
      return {
        conversation: await rowsOf('conversation_artifact_sessions', id, 'id'),
        ...Object.fromEntries(
          await Promise.all(
            tables.map(async ({ name }) => [name, await rowsOf(name, id)]),
          ),
        ),
      };
    },
    renderScreen: (overviewContent?: ReactNode) => (
      <ConversationScreen
        overviewContent={overviewContent}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={selection ? allowWarmConversationSender(send) : send}
        voiceSelection={{ revision, resolve: jest.fn() }}
        navigationRouteKey="synthetic-route"
        isEntryCurrent={isEntryCurrent}
      />
    ),
    close() {
      store.dispose();
      f.close();
    },
  };
}
