import { createReminderHostDeliveries } from './createReminderHostDeliveries';
import { StartupInitialEntry } from '../appEntry/StartupOverviewCanonicalEntry';
import { useAppRuntimeActive } from '../appEntry/AppRuntimeActivation';
import { createStartupReminderEvidence } from './startupReminderEvidence';
import {
  createDailyReminderNavigationWake,
  navigationRouteKeys,
} from './dailyReminderNavigationWake';
import { useContext, useEffect, useRef } from 'react';
import { useConversationSessions } from '../ragConversation/ConversationSessionsContext';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import { useAppointmentReminderRuntime } from './AppointmentReminderContext';
import { registerDailyReminderConsumer } from './dailyReminderDelivery';
import { observeDailyReminderHistory } from './dailyReminderHistoryRecovery';
import { createReminderNavigationDecisions } from './reminderNavigationDecisions';
import { dailyReminderIntentStore } from './dailyReminderIntentStore';
import { pruneClosedReminderRoutes } from './dailyReminderRouteCleanup';
import {
  createDailyReminderDrain,
  executeReminderWork,
} from './dailyReminderDrain';
import { restoreDailyReportConversation } from '../aiFeatures/integration/restoreDailyReportConversation';
import { dailyReportConversationIntentStore } from '../aiFeatures/integration/dailyReportConversationIntentStore';
import { createReminderRouteCleanups } from './reminderRouteCleanups';
import type { ReplyDeliverySettings } from '../replyNotifications/replyDeliverySettings';
import { useReplyDeliveryFromHost } from '../replyNotifications/observeReplyFromHost';
import { subscribeAppointmentReminderOpened } from './nativeReminderBridge';
/** One inbox drain lives outside retained navigation scenes. */
export function AppointmentReminderDeliveryHost(
  props: {
    readonly controller: NavigationController<AppNavigationRoute>;
    readonly executeReminderEntry?: typeof executeReminderWork;
    readonly promptAllowed?: () => boolean;
    readonly capturePromptRoot?: () => () => boolean;
    readonly canRestoreEntry?: () => Promise<boolean>;
    readonly onExplicitReminderOpened?: () => void;
  } & ReplyDeliverySettings,
) {
  const {
    controller,
    promptAllowed,
    canEnterReply,
    retention,
    openConversationRoot,
    capturePromptRoot,
    onExplicitReminderOpened,
    executeReminderEntry,
    canRestoreEntry,
  } = props;
  const runtime = useAppointmentReminderRuntime();
  const sessions = useConversationSessions();
  useReplyDeliveryFromHost(props);
  const initial = useContext(StartupInitialEntry);
  const runtimeActive = useAppRuntimeActive();
  const runtimeActiveRef = useRef(runtimeActive);
  runtimeActiveRef.current = runtimeActive;
  const reconcile = useRef<() => void>(() => {});
  useEffect(() => {
    if (!runtime) return;
    let active = true;
    const lifetime = new AbortController();
    const canReport = () => active && AppState.currentState === 'active';
    const pass = createStartupReminderEvidence(
      status => initial?.classify('reminders', status),
      () => canReport() && promptAllowed?.() !== false,
    );
    let retryWhenNavigationAvailable = false;
    const retryNavigation = () => {
      retryWhenNavigationAvailable = true;
    };
    const dailyNavigationWake = createDailyReminderNavigationWake({
      isSettled: () => !controller.getSnapshot().isTransitioning,
      // Wake the existing route and protection checks, not just startup evidence.
      canWake: () => active,
      retry: () => drainDaily(),
    });
    const navigationDecisions = createReminderNavigationDecisions(
      controller,
      runtime,
      retryNavigation,
      () => dailyNavigationWake.confirm(controller.requestTabSwitchDecision),
    );
    const { destination, deliverDaily, deliver } = createReminderHostDeliveries(
      {
        controller,
        runtime,
        navigationDecisions,
        sessions,
        active: () => active,
        signal: lifetime.signal,
        canEnterReply,
        retention,
        openConversationRoot,
        promptAllowed,
        capturePromptRoot,
        onExplicitReminderOpened,
        retryNavigation,
        retryDailyNavigation: dailyNavigationWake.busy,
        drainConversation: () => drainConversation(),
      },
    );
    runtime.dailyReportSelection.selectReminder = destination.select;
    const unregisterDaily = registerDailyReminderConsumer(destination.accept);
    reconcile.current = () =>
      runtime.coordinator.reconcile().catch(() => undefined);
    let appointmentQueue = Promise.resolve();
    let conversationQueue = Promise.resolve();
    let conversationRestorePending = true;
    let conversationRestoreDeferred = false;
    const cleanups = createReminderRouteCleanups({
      runtime,
      controller,
      dismiss: destination.dismiss,
    });
    const execute = executeReminderEntry ?? executeReminderWork;
    const drainConversation = () => {
      conversationQueue = conversationQueue
        .then(() =>
          execute(async () => {
            // A locked dismissal is retried by the next lifecycle, not by navigation guard publications.
            try {
              await dailyReportConversationIntentStore.retryDismissals();
            } catch {
              return pass.record('restore', 'unavailable');
            }
            if (!conversationRestorePending)
              return pass.record('restore', 'settled');
            if (canRestoreEntry && !(await canRestoreEntry()))
              return pass.record('restore', 'settled');
            if ((await dailyReminderIntentStore.read())?.active)
              return pass.record('restore', 'settled');
            const result = await restoreDailyReportConversation({
              controller,
              runtime,
              confirm: navigationDecisions.conversation,
            });
            if (controller.getSnapshot().currentRoute.name !== 'root')
              initial?.explicit();
            pass.record(
              'restore',
              result === 'done' ? 'settled' : 'unavailable',
            );
            if (result === 'busy') {
              if (!runtime.dailyReportTargets.size)
                retryWhenNavigationAvailable = true;
            } else {
              conversationRestorePending = false;
              conversationRestoreDeferred = result === 'deferred';
            }
          }),
        )
        .catch(() => pass.record('restore', 'unavailable'));
    };
    const dailyDrain = createDailyReminderDrain({
      runNavigationAttempt: dailyNavigationWake.attempt,
      cleanup: cleanups.daily,
      shouldRestore: canRestoreEntry,
      restore: destination.restore,
      deliver: deliverDaily,
      onBusy: dailyNavigationWake.busy,
      onClosed: drainConversation,
      onInitialResult: result => pass.record('daily', result),
    });
    const drainDaily = () => execute(dailyDrain).catch(() => undefined);
    const stopHistory = observeDailyReminderHistory(sessions, drainDaily);
    const drain = () => {
      const previous = appointmentQueue;
      appointmentQueue = execute(async () => {
        await previous;
        const result = await deliver();
        const unavailable = result === 'deferred' || result === 'error';
        pass.record('appointment', unavailable ? 'unavailable' : 'settled');
      }).catch(() => undefined);
      drainConversation();
      drainDaily();
    };
    let unsubscribe = () => {};
    try {
      unsubscribe = subscribeAppointmentReminderOpened(drain);
    } catch {
      // Reconciliation exposes a missing bridge as an error, never a fake schedule.
    }
    const subscription = subscribeToAppStateChanges(state => {
      if (state !== 'active') return;
      cleanups.conversation();
      if (conversationRestoreDeferred) {
        conversationRestorePending = true;
        conversationRestoreDeferred = false;
      }
      if (runtimeActiveRef.current) reconcile.current();
      drain();
    });
    let routeKeys = navigationRouteKeys(controller.getSnapshot());
    const navigation = controller.subscribe(() => {
      const snapshot = controller.getSnapshot();
      dailyNavigationWake.settled();
      const nextRouteKeys = navigationRouteKeys(snapshot);
      const routesChanged = routeKeys !== nextRouteKeys;
      routeKeys = nextRouteKeys;
      const activeRoute = (key: string) =>
        snapshot.routes.some(route => route.key === key);
      pruneClosedReminderRoutes(runtime, activeRoute);
      cleanups.conversation();
      const dailyRouteClosed = [...runtime.dailyReportTargets.keys()].some(
        key => !activeRoute(key),
      );
      if (retryWhenNavigationAvailable && !snapshot.isTransitioning) {
        retryWhenNavigationAvailable = false;
        drain();
      } else if (dailyRouteClosed && routesChanged) drainDaily();
    });
    if (runtimeActiveRef.current && !initial) reconcile.current();
    const retry = initial?.subscribeRetry(() => {
      pass.reset();
      drain();
    });
    drain();
    return () => {
      active = false;
      retry?.();
      lifetime.abort();
      if (runtime.dailyReportSelection.selectReminder === destination.select)
        runtime.dailyReportSelection.selectReminder = null;
      unregisterDaily();
      stopHistory();
      unsubscribe();
      subscription.remove();
      navigation();
    };
  }, [
    initial,
    controller,
    runtime,
    executeReminderEntry,
    canRestoreEntry,
    promptAllowed,
    capturePromptRoot,
    onExplicitReminderOpened,
    sessions,
    openConversationRoot,
    canEnterReply,
    retention,
  ]);
  useEffect(() => {
    if (runtimeActive && initial) reconcile.current();
  }, [initial, runtimeActive]);
  return null;
}
