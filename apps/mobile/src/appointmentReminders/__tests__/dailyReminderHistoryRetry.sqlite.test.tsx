import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AppState, DeviceEventEmitter, Text } from 'react-native';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { ReminderGate } from '../../assistantAppearance/GatedReminderDeliveryHost';
import { createNavigationController } from '../../navigation/navigationController';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../ragConversation/ConversationSessionsContext';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { t } from '../../i18n';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../AppointmentReminderContext';
import { dailyReminderIntentStore } from '../dailyReminderIntentStore';
import {
  createDailyReminderHistoryFixture,
  installDailyReminderBridge,
} from '../testSupport/dailyReminderHistoryFixture';
import { visibleSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));

jest.mock('../../appEntry/rootURLBridge', () => ({
  rootURLBridge: {
    peek: jest.fn(async () => null),
    subscribe: jest.fn(() => () => {}),
  },
}));
jest.mock('../../replyNotifications/nativeReplyNotifications', () => ({
  nativeReplyNotifications: () => ({ consumeTarget: async () => null }),
}));

test.each(['cold', 'warm', 'retired'])(
  'a Daily Report tap preserves its original owner through %s history recovery',
  async mode => {
    const {
      fixture,
      original,
      question,
      history,
      failFirstRead,
      selection,
      generate,
      options,
    } = await createDailyReminderHistoryFixture();
    const { tap, inbox, acknowledge, consume } = installDailyReminderBridge(
      mode === 'cold',
    );
    const runtime = createAppointmentReminderRuntime(
      async () => createAppointmentStore([]).repository,
    );
    const controller = createNavigationController<AppNavigationRoute>('root');
    const root = controller.getSnapshot().currentRoute;
    controller.registerLeaveGuard(root.key, async () => true);
    const selectTab = jest.fn();
    const send = jest.fn(async () => {
      throw new Error('Unexpected report request');
    });
    let store!: ConversationSessions;
    function Conversation() {
      store = useConversationSessions();
      const [historyOpen, setHistoryOpen] = useState(false);
      useEffect(() => store.setRootConversationVisible(true), []);
      return (
        <ConversationScreen
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
          onSend={send}
          overviewContent={
            historyOpen ? undefined : <Text>Synthetic dashboard</Text>
          }
          onOpenHistory={() => setHistoryOpen(true)}
        />
      );
    }

    const priorAppState = AppState.currentState;
    AppState.currentState = 'active';
    const view = await render(
      <ConversationSessionsProvider options={options}>
        <AppointmentReminderProvider runtime={runtime}>
          <Conversation />
          <ReminderGate
            controller={controller}
            ready
            selectTab={selectTab}
            retention={options.retention}
          />
        </AppointmentReminderProvider>
      </ConversationSessionsProvider>,
    );
    try {
      await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
      const { activeId: owner, sessions } = store.getSnapshot();
      const sessionIds = sessions.map(session => session.id);
      const saveCard = jest.spyOn(store, 'saveTaskCard');
      expect(store.toolSourceSessionId(owner)).toBe(original.id);
      if (mode !== 'cold') {
        await act(async () => {
          inbox.push(tap);
          DeviceEventEmitter.emit('appointmentReminderOpened');
        });
      }
      await waitFor(async () =>
        expect(await dailyReminderIntentStore.read()).toMatchObject({
          active: true,
          entry: {
            conversationOwner: { id: original.id, version: original.version },
          },
        }),
      );
      expect(selectTab).toHaveBeenCalledWith('conversation');
      expect(acknowledge).not.toHaveBeenCalled();
      await act(async () => failFirstRead());
      const retryLabel = t('ragConversation.history.retryRestore');
      expect(screen.queryByRole('button', { name: retryLabel })).toBeNull();
      await fireEvent.press(
        screen.getByTestId('conversation-composer-history'),
      );
      const retry = await screen.findByRole('button', { name: retryLabel });

      const validate = fixture.storage.validateWarmLease;
      let releaseProof!: () => void;
      const proof = jest
        .spyOn(fixture.storage, 'validateWarmLease')
        .mockImplementationOnce(
          (...args) =>
            new Promise(resolve => {
              releaseProof = () => resolve(validate(...args));
            }),
        );
      await fireEvent.press(retry);
      expect(screen.getByTestId('conversation-history-restoring')).toBeTruthy();
      expect(screen.queryByRole('button', { name: retryLabel })).toBeNull();
      const retryFlight = store.retryRestore(owner);
      expect(store.retryRestore(owner)).toBe(retryFlight);
      await waitFor(() => expect(proof).toHaveBeenCalledTimes(1));
      expect(acknowledge).not.toHaveBeenCalled();
      await act(async () => {
        const removal = mode === 'retired' ? store.remove(owner) : undefined;
        if (mode === 'retired')
          expect(options.retention.activeLease(owner)).toBeNull();
        releaseProof();
        await retryFlight;
        await removal;
      });
      if (mode === 'retired') {
        const replacement = store.getSnapshot().activeId;
        expect(replacement).not.toBe(owner);
        expect(
          await fixture.storage.activeSessionVersion(original.id),
        ).toBeNull();
        const attempts = consume.mock.calls.length;
        await act(async () => {
          inbox.push(tap);
          DeviceEventEmitter.emit('appointmentReminderOpened');
        });
        await waitFor(() =>
          expect(consume.mock.calls.length).toBeGreaterThan(attempts),
        );
        expect(acknowledge).not.toHaveBeenCalled();
        expect(options.retention.activeLease(replacement)).toBeNull();
        expect(await dailyReminderIntentStore.read()).toMatchObject({
          active: true,
          entry: {
            conversationOwner: { id: original.id, version: original.version },
          },
        });
        expect(history).toHaveBeenCalledTimes(1);
        expect(saveCard).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(generate).not.toHaveBeenCalled();
        return;
      }

      const restored = store
        .getSnapshot()
        .sessions.find(row => row.id === owner)!;
      expect(
        visibleSavedHistoryDisplay(restored)?.map(item => item.row),
      ).toEqual([expect.objectContaining({ id: 'synthetic-turn', question })]);
      await waitFor(() =>
        expect(acknowledge).toHaveBeenCalledWith(tap.deliveryTimestamp),
      );
      const opens = selectTab.mock.calls.length;
      await act(async () => {
        inbox.push(tap);
        DeviceEventEmitter.emit('appointmentReminderOpened');
      });
      await waitFor(() => expect(acknowledge).toHaveBeenCalledTimes(2));

      expect(selectTab).toHaveBeenCalledWith('conversation');
      expect(selectTab).toHaveBeenCalledTimes(opens);
      expect(controller.getSnapshot().routes).toEqual([root]);
      expect(store.getSnapshot().activeId).toBe(owner);
      expect(store.getSnapshot().sessions.map(session => session.id)).toEqual(
        sessionIds,
      );
      expect(options.retention.activeLease(owner)).toEqual({
        id: original.id,
        version: original.version,
      });
      expect(history).toHaveBeenCalledTimes(2);
      expect(saveCard).toHaveBeenCalledTimes(1);
      expect(
        await fixture.storage.readTaskCards(original.id, original.version),
      ).toEqual([
        expect.objectContaining({
          id: 'daily-reminder:1700000000.0',
          task: expect.objectContaining({
            kind: 'daily_report',
            reminder: true,
          }),
        }),
      ]);
      expect(await dailyReminderIntentStore.read()).toMatchObject({
        active: false,
        entry: {
          conversationOwner: { id: original.id, version: original.version },
        },
      });
      expect(selection).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      AppState.currentState = priorAppState;
      fixture.store.dispose();
      fixture.close();
    }
  },
);
