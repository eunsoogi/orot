import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { createDailyReportIdentity } from '@orot/domain';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createDailyReminderConversation } from '../../appointmentReminders/dailyReminderConversation';
import { parseDailyReminderEntry } from '../../appointmentReminders/dailyReminderDelivery';
import { createNavigationController } from '../../navigation/navigationController';
import { replyFocus } from '../../replyNotifications/replyFocus';
import { createReplyOpen } from '../../replyNotifications/replyOpen';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import {
  minute,
  saveTurn,
} from '../../storage/testSupport/joinedConversationFixture';
import { captureObservedVoiceCloseAuthority } from '../../voiceConversation/observedVoiceCaptions';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import {
  cloud,
  joinedScreen,
  onDevice,
  selectModel,
} from '../testSupport/joinedScreenFixture';

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').writableKeychainMock(
    'when-unlocked',
    true,
  ),
);

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(ports.hasPicker).mockReturnValue(true);
});
afterEach(() => {
  AppState.currentState = phase;
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});

const reminder = parseDailyReminderEntry(
  { kind: 'daily_report', deliveryTimestamp: '1700000000' },
  'Asia/Seoul',
)!;
const reminderTask = {
  kind: 'daily_report' as const,
  identity: createDailyReportIdentity('2023-11-15', 'Asia/Seoul'),
  reminder: true as const,
};

/** Fourteen turns of model A with a reminder card, then two of model B. */
async function opened(
  run: (
    f: ReturnType<typeof joinedScreen> & {
      reply: (messageId: string) => Promise<unknown>;
      remind: () => Promise<unknown>;
      rows: (id: string) => Promise<Record<string, unknown[]>>;
      route: () => string;
    },
  ) => Promise<void>,
  storedCard = true,
) {
  await withMigratedDatabase(async ({ database }) => {
    const f = joinedScreen(database, cloud);
    await selectModel(f.storage, onDevice, 'earlier', minute(0));
    for (let turn = 0; turn < 14; turn++)
      await saveTurn(f.storage, 'earlier', `0-${turn}`, minute(turn));
    if (storedCard)
      await f.storage.writeTaskCard({
        sessionId: 'earlier',
        sessionVersion: 0,
        id: reminder.entryKey,
        createdAt: minute(1),
        expectedRevision: null,
        task: reminderTask,
      });
    await selectModel(f.storage, cloud, 'current', minute(20));
    for (let turn = 0; turn < 2; turn++)
      await saveTurn(f.storage, 'current', `1-${turn}`, minute(20 + turn));
    const view = await f.mount();
    await screen.findByText('Answer 1-1');
    const controller = createNavigationController<AppNavigationRoute>('root');
    const entry = {
      controller,
      sessions: f.store(),
      retention: f.options.retention,
      canEnter: () => true,
      confirm: async () => 'approved' as const,
    };
    try {
      await run({
        ...f,
        reply: messageId =>
          createReplyOpen({
            ...entry,
            read: async () => ({ createdAt: minute(2) }),
          })({
            requestId: messageId,
            sessionId: 'earlier',
            sessionVersion: 0,
            messageId,
          }),
        remind: () =>
          createDailyReminderConversation({ ...entry, openRoot: () => true })({
            ...reminder,
            conversationOwner: {
              id: 'earlier',
              version: 0,
              createdAt: minute(0),
            },
          }),
        route: () => controller.getSnapshot().currentRoute.name,
        async rows(id) {
          const found: Record<string, unknown[]> = {};
          for (const table of [
            'conversation_requests',
            'conversation_artifacts',
            'conversation_direct_photo_replies',
            'conversation_task_cards',
            'conversation_voice_end_markers',
            'conversation_voice_observed_captions',
          ])
            found[table] = (
              await database.execute(
                `SELECT * FROM ${table} WHERE session_id = ?`,
                [id],
              )
            ).rows.map(row => ({ ...row }));
          return found;
        },
      });
    } finally {
      await view.unmount();
    }
  });
}

test.each(['reply', 'daily reminder'] as const)(
  'opened from a %s, text, photos, a call with captions and a new card are stored in the current conversation',
  async from => {
    await opened(async f => {
      const active = f.store().getSnapshot().activeId;
      const before = await f.rows('earlier');
      await act(async () => {
        expect(await (from === 'reply' ? f.reply('0-1') : f.remind())).toBe(
          'opened',
        );
      });
      expect(f.route()).toBe('conversation-follow-up');
      // Older pages load until the opened entry is on screen.
      await waitFor(() =>
        expect(screen.getByTestId('conversation-reply-focus')).toBeTruthy(),
      );
      expect(screen.getByText('Answer 0-1')).toBeTruthy();
      expect(f.store().getSnapshot().activeId).toBe(active);

      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic typed question',
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      expect(await screen.findByText('Synthetic new reply')).toBeTruthy();
      expect(f.send).toHaveBeenCalledTimes(1);
      expect(f.send.mock.calls[0]![0]).toBe('Synthetic typed question');
      expect(f.send.mock.calls[0]![3]?.retentionSession?.id).toBe('current');

      const photo = setupPhotoSend();
      const live = { current: () => true, subscribe: () => () => {} };
      jest.mocked(ports.pick).mockResolvedValue(photo.input.jpegBase64);
      jest
        .mocked(ports.authorization)
        .mockResolvedValue({ selected: photo.input.selected, ...live });
      jest.mocked(ports.grant).mockResolvedValue(live);
      await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic caption',
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      expect(await screen.findByText('합성 사진 설명')).toBeTruthy();

      await act(async () => {
        await f.store().captureVoiceEnd(active, 'live-1-1')?.(
          { callId: 'live-1-1', durationSeconds: 8 },
          {
            callId: 'live-1-1',
            status: 'observed_incomplete',
            lines: [{ order: 1, role: 'user', text: 'Synthetic caption line' }],
          },
          captureObservedVoiceCloseAuthority(),
        );
        await f.store().saveTaskCard(active, 'synthetic-card', reminderTask);
      });
      const current = await f.rows('current');
      expect(current.conversation_requests).toHaveLength(3);
      expect(current.conversation_direct_photo_replies).toHaveLength(1);
      expect(current.conversation_voice_end_markers).toHaveLength(1);
      expect(current.conversation_voice_observed_captions).toHaveLength(1);
      expect(current.conversation_task_cards).toMatchObject([
        { id: 'synthetic-card' },
      ]);
      // The earlier conversation keeps exactly what it had.
      expect(await f.rows('earlier')).toEqual(before);
    });
  },
);

test('a reminder without a stored card gets its card in the current conversation', async () => {
  await opened(async f => {
    const before = await f.rows('earlier');
    await act(async () => {
      expect(await f.remind()).toBe('opened');
    });
    expect(await f.rows('earlier')).toEqual(before);
    expect((await f.rows('current')).conversation_task_cards).toMatchObject([
      { id: reminder.entryKey },
    ]);
  }, false);
});

test('a reply that is no longer stored opens nothing', async () => {
  await opened(async f => {
    const open = createReplyOpen({
      controller: createNavigationController<AppNavigationRoute>('root'),
      sessions: f.store(),
      retention: f.options.retention,
      read: jest
        .fn()
        .mockResolvedValueOnce({ createdAt: minute(2) })
        .mockResolvedValue(null),
      canEnter: () => true,
      confirm: async () => 'approved',
    });
    expect(
      await open({
        requestId: '0-1',
        sessionId: 'earlier',
        sessionVersion: 0,
        messageId: '0-1',
      }),
    ).toBe('missing');
    expect(replyFocus.get()).toBeNull();
  });
});
