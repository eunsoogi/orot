import { claimDailyReminderPrompt } from './dailyReminderPromptReceipt';
import { useConversationSessions } from '../ragConversation/ConversationSessionsContext';
import { createDailyReminderConversation } from './dailyReminderConversation';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import { useAppointmentReminderRuntime } from './AppointmentReminderContext';
import { createAppointmentReminderDelivery } from './reminderCoordinator';
import { createReminderVisitOpener } from './reminderVisitOpener';
import { createDailyReminderDelivery } from './dailyReminderDelivery';
import { createDailyReminderDestination } from './dailyReminderDestination';
import { createReminderNavigationDecisions } from './reminderNavigationDecisions';
import { dailyReminderIntentStore } from './dailyReminderIntentStore';
import type { ReplyDeliverySettings } from '../replyNotifications/replyDeliverySettings';
import {
  showDailyReminderUnavailable,
  showReminderUnavailable,
} from './reminderUnavailable';
import {
  consumeAppointmentReminderTarget,
  consumeDailyReminderTarget,
  acknowledgeDailyReminderTarget,
} from './nativeReminderBridge';

/** Construction only: the same mounted delivery effect still drains these
 * exact native inboxes and owns all subscriptions. */
export function createReminderHostDeliveries(input: {
  controller: NavigationController<AppNavigationRoute>;
  runtime: NonNullable<ReturnType<typeof useAppointmentReminderRuntime>>;
  navigationDecisions: ReturnType<typeof createReminderNavigationDecisions>;
  sessions: ReturnType<typeof useConversationSessions>;
  active: () => boolean;
  signal: AbortSignal;
  canEnterReply: ReplyDeliverySettings['canEnterReply'];
  retention: ReplyDeliverySettings['retention'];
  openConversationRoot: ReplyDeliverySettings['openConversationRoot'];
  promptAllowed: (() => boolean) | undefined;
  capturePromptRoot: (() => () => boolean) | undefined;
  onExplicitReminderOpened: (() => void) | undefined;
  retryNavigation: () => void;
  retryDailyNavigation: () => void;
  drainConversation: () => void;
}) {
  const {
    controller,
    runtime,
    navigationDecisions,
    sessions,
    active,
    signal,
    canEnterReply,
    retention,
    openConversationRoot,
    promptAllowed,
    capturePromptRoot,
    onExplicitReminderOpened,
    retryNavigation,
    retryDailyNavigation,
    drainConversation,
  } = input;
  const destination = createDailyReminderDestination({
    ...dailyReminderIntentStore,
    consumeOnOpened: true,
    onConsumed: () => drainConversation(),
    open: createDailyReminderConversation({
      controller,
      sessions,
      confirm: navigationDecisions.daily,
      openRoot: openConversationRoot,
      canEnter: canEnterReply,
      isCurrent: active,
      retention: retention,
      signal: signal,
      claimPrompt: claimDailyReminderPrompt,
      promptAllowed,
      capturePromptRoot,
    }),
  });
  const deliverDaily = createDailyReminderDelivery({
    consume: consumeDailyReminderTarget,
    acknowledge: acknowledgeDailyReminderTarget,
    alreadyHandled: destination.alreadyHandled,
    onBusy: retryDailyNavigation,
    // The destination confirms after durable storage, immediately before pushing the route.
    confirm: async () => 'approved',
    unavailable: showDailyReminderUnavailable,
    onOpened: onExplicitReminderOpened,
  });
  const deliver = createAppointmentReminderDelivery({
    consumeTarget: consumeAppointmentReminderTarget,
    loadAppointments: runtime.list,
    confirmNavigation: navigationDecisions.appointment,
    openVisitPreparation: createReminderVisitOpener({
      controller,
      runtime,
      routeIsCurrent: navigationDecisions.appointmentRouteIsCurrent,
      onBusy: retryNavigation,
      onOpened: onExplicitReminderOpened,
    }),
    onUnavailable: showReminderUnavailable,
  });

  return { destination, deliverDaily, deliver };
}
