import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedNavigator';
import { act, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { createAppointmentStore } from '../../../test-support/appointmentStore';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { AppointmentReminderDeliveryHost } from '../../appointmentReminders/AppointmentReminderDeliveryHost';
import { createNavigationController } from '../../navigation/navigationController';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSessionOptions } from '../../ragConversation/conversationSessionTypes';
import { observeReplyDelivery } from '../../replyNotifications/observeReplyDelivery';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { cancelClearedNotices } from '../cancelClearedNotices';

const installReminders = mockNativeModulePerTest('AppointmentReminderModule');
const installReplies = mockNativeModulePerTest('ReplyNotificationModule');
let alert: jest.SpyInstance;
beforeEach(() => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alert.mockRestore());

/** Hands out one tapped notification, as iOS does. */
const tapped = (target: unknown) => {
  let left = target;
  const consumed = jest.fn(async () => {
    const value = left;
    left = null;
    return value;
  });
  return consumed;
};
const reminders = (consumeTarget: () => Promise<unknown> = async () => null) =>
  installReminders({
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    authorizationStatus: async () => 'authorized',
    readSelection: async () => null,
    replace: async () => undefined,
    consumeDailyTarget: async () => null,
    consumeTarget,
  });

/** Taps the reminder of a visit that is no longer stored. */
async function openVisitNotice() {
  const consumed = tapped({
    appointmentId: 'synthetic-visit',
    timeKey: 'instant:1',
  });
  reminders(consumed);
  const list = jest.fn(async () => []);
  const controller = createNavigationController<AppNavigationRoute>('root');
  const runtime = createAppointmentReminderRuntime(async () => ({
    ...createAppointmentStore().repository,
    list,
  }));
  const view = await render(
    <AppointmentReminderProvider runtime={runtime}>
      <AppointmentReminderDeliveryHost controller={controller} />
    </AppointmentReminderProvider>,
  );
  await waitFor(() => expect(list).toHaveBeenCalled());
  await act(async () => {});
  await view.unmount();
  return controller;
}

/** Taps the notification of a reply that is no longer stored. */
async function openReplyNotice(requestId: string) {
  reminders();
  const acknowledgeTarget = jest.fn(async () => undefined);
  installReplies({
    consumeTarget: tapped({
      requestId,
      sessionId: 'synthetic-session',
      messageId: 'synthetic-answer',
      sessionVersion: '2',
    }),
    acknowledgeTarget,
  });
  const retention = {
    activeLease: () => undefined,
  } as unknown as NonNullable<ConversationSessionOptions['retention']>;
  const controller = createNavigationController<AppNavigationRoute>('root');
  const stop = observeReplyDelivery({
    controller,
    sessions: createConversationSessions({ retention }),
    retention,
    loadLocalData: async () =>
      ({
        openConversationArtifactStorage: async () => ({
          listCompletionIdentities: async () => [],
        }),
      }) as never,
    canEnter: () => true,
    confirm: async () => 'approved',
    execute: work => work(),
  });
  await waitFor(() =>
    expect(acknowledgeTarget).toHaveBeenCalledWith(requestId),
  );
  stop();
  return controller;
}

test('a notification of deleted data opens the app without an error', async () => {
  // Without a clear, a tap that finds nothing is explained.
  await openVisitNotice();
  expect(alert).toHaveBeenCalledTimes(1);
  await openReplyNotice('before');
  expect(alert).toHaveBeenCalledTimes(2);

  installReplies({ removeAll: async () => undefined });
  await expect(cancelClearedNotices(['reply'])).resolves.toEqual([]);
  const visit = await openVisitNotice();
  const reply = await openReplyNotice('after');
  expect(alert).toHaveBeenCalledTimes(2);
  for (const controller of [visit, reply])
    expect(controller.getSnapshot().routes.map(({ name }) => name)).toEqual([
      'root',
    ]);
});
