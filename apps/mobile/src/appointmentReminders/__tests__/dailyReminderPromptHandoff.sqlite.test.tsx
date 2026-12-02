import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useEffect } from 'react';
import { setGenericPassword } from 'react-native-keychain';
import { AppState, DeviceEventEmitter } from 'react-native';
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

import { useAppRootTab } from '../../routes/useAppRootTab';
import { useDailyReminderPrompt } from '../useDailyReminderPrompt';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';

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

test.each([
  ['ready', 'same'],
  ['ready', 'different'],
  ['retry', 'same'],
  ['retry', 'different'],
] as const)(
  'dispatches only to the same protected owner across reminder consumption (%s History, %s owner)',
  async (historyState, ownerChange) => {
    const { fixture, original, history, options, generate, failFirstRead } =
      await createDailyReminderHistoryFixture();
    if (historyState === 'ready')
      history
        .mockReset()
        .mockImplementation(
          conversationSavedHistoryDisplayOption(async () => fixture.storage),
        );
    const { tap, inbox, acknowledge } = installDailyReminderBridge(false);
    tap.deliveryTimestamp = String((Date.now() - 5) / 1000);
    const runtime = createAppointmentReminderRuntime(
      async () => createAppointmentStore([]).repository,
    );
    const controller = createNavigationController<AppNavigationRoute>('root');
    const root = controller.getSnapshot().currentRoute;
    controller.registerLeaveGuard(root.key, async () => true);
    const sender = jest.fn().mockResolvedValue({ status: 'no_evidence' });
    const dailyReport = {} as NonNullable<AiFeatureServices['dailyReport']>;
    let store!: ConversationSessions;
    function Harness() {
      const tabs = useAppRootTab();
      const { subscribeRootConversationVisibility } = tabs;
      const sessions = useConversationSessions();
      store = sessions;
      useEffect(
        () =>
          subscribeRootConversationVisibility(
            sessions.setRootConversationVisible,
          ),
        [sessions, subscribeRootConversationVisibility],
      );
      const openReport = useDailyReminderPrompt({
        canonical: true,
        rootKey: root.key,
        store,
        isVisible: () =>
          tabs.activeTabRef.current === 'overview' &&
          controller.getSnapshot().currentRoute.key === root.key,
        services: { dailyReport, sendRagMessage: sender },
      });
      return (
        <>
          <ReminderGate
            controller={controller}
            ready
            selectTab={tabs.selectActiveTab}
            capturePromptTab={tabs.capturePromptTab}
            retention={options.retention}
          />
          <ConversationScreen
            onBack={jest.fn()}
            onOpenSource={jest.fn()}
            onSend={sender}
            onOpenDailyReport={openReport}
          />
        </>
      );
    }
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const view = await render(
      <ConversationSessionsProvider options={options}>
        <AppointmentReminderProvider runtime={runtime}>
          <Harness />
        </AppointmentReminderProvider>
      </ConversationSessionsProvider>,
    );
    const writePassword = jest.mocked(setGenericPassword);
    const originalWrite = writePassword.getMockImplementation()!;
    let releaseWrite!: () => void;
    const writeReleased = new Promise<void>(resolve => {
      releaseWrite = resolve;
    });
    writePassword.mockImplementation(async (...args) => {
      const result = await originalWrite(...args);
      // Hold the native write completion after the consumed intent becomes readable.
      if (args[0] === 'daily-reminder' && JSON.parse(args[1]).active === false)
        await writeReleased;
      return result;
    });
    const emitTap = () => {
      inbox.push(tap);
      DeviceEventEmitter.emit('appointmentReminderOpened');
    };
    try {
      if (historyState === 'retry') {
        await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
        await act(async () => emitTap());
        await waitFor(async () =>
          expect(await dailyReminderIntentStore.read()).toMatchObject({
            active: true,
            entry: {
              conversationOwner: { id: original.id, version: original.version },
            },
          }),
        );
        await act(async () => failFirstRead());
        const retry = await screen.findByRole('button', {
          name: t('ragConversation.history.retryRestore'),
        });
        expect(sender).not.toHaveBeenCalled();
        await fireEvent.press(retry);
      }
      await waitFor(() => {
        const snapshot = store.getSnapshot();
        const ready = snapshot.sessions.find(
          session => session.id === snapshot.activeId,
        )!;
        expect(
          visibleSavedHistoryDisplay(ready)?.map(item => item.row.id),
        ).toEqual(['synthetic-turn']);
      });
      const owner = store.getSnapshot().activeId;
      const lease = { id: original.id, version: original.version };
      if (historyState === 'ready') await act(async () => emitTap());
      await waitFor(async () =>
        expect(await dailyReminderIntentStore.read()).toMatchObject({
          active: false,
          entry: { conversationOwner: lease },
        }),
      );
      expect(acknowledge).not.toHaveBeenCalled();
      expect(sender).not.toHaveBeenCalled();
      const before = controller.getSnapshot();
      await act(async () => {
        // This publishes a new settled snapshot while leaving the root stack intact.
        expect(await controller.requestTabSwitch()).toBe(true);
        if (ownerChange === 'different') {
          const other = 'synthetic-other-reminder-owner';
          await fixture.storage.createSession(
            other,
            await fixture.storage.currentGeneration(),
          );
          const otherId = await store.attachExisting(
            other,
            0,
            '2023-11-16T12:00:00.000Z',
          );
          expect(options.retention.activeLease(otherId)).toMatchObject({
            id: other,
            version: 0,
          });
          expect(store.getSnapshot().activeId).toBe(otherId);
        }
      });
      const after = controller.getSnapshot();
      expect(after).not.toBe(before);
      expect(after.routes).toBe(before.routes);
      expect(after.currentRoute).toBe(root);
      expect(options.retention.activeLease(owner)).toMatchObject(lease);
      if (ownerChange === 'different')
        expect(store.getSnapshot().activeId).not.toBe(owner);
      else expect(store.getSnapshot().activeId).toBe(owner);
      await act(async () => releaseWrite());
      await waitFor(() =>
        expect(acknowledge).toHaveBeenCalledWith(tap.deliveryTimestamp),
      );
      const count = ownerChange === 'different' ? 0 : 1;
      expect(sender).toHaveBeenCalledTimes(count);
      if (count) {
        expect(sender.mock.calls[0]?.[0]).toBe(t('dailyReport.title'));
        expect(sender.mock.calls[0]?.[4]).toMatchObject({
          intent: 'daily-report',
          reportRequest: todayIdentity(),
        });
      }
      await act(async () => emitTap());
      await waitFor(() => expect(acknowledge).toHaveBeenCalledTimes(2));
      expect(sender).toHaveBeenCalledTimes(count);
      expect(generate).not.toHaveBeenCalled();
    } finally {
      releaseWrite();
      writePassword.mockImplementation(originalWrite);
      await view.unmount();
      AppState.currentState = prior;
      fixture.store.dispose();
      fixture.close();
    }
  },
);
