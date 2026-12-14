import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { StartupInitialEntry } from '../appEntry/StartupOverviewCanonicalEntry';
import { useAppRuntimeActive } from '../appEntry/AppRuntimeActivation';
import { useContext, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { AppointmentReminderDeliveryHost } from '../appointmentReminders/AppointmentReminderDeliveryHost';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import type { AppRootTab } from '../navigation/rootTabs';
import type { ReplyDeliverySettings } from '../replyNotifications/replyDeliverySettings';
import { reconcileReplyPrivacy } from '../replyNotifications/reconcileReplyPrivacy';
import { nativeReplyNotifications } from '../replyNotifications/nativeReplyNotifications';
import { createEntryArbiter } from '../appEntry/entryArbiter';
import { RootURLDeliveryHost } from '../appEntry/RootURLDeliveryHost';
import { rootURLBridge } from '../appEntry/rootURLBridge';
import { useAssistantAppearance } from './AssistantAppearanceProvider';

export function GatedReminderDeliveryHost({
  controller,
  selectTab,
  capturePromptTab,
  ...replySettings
}: {
  controller: NavigationController<AppNavigationRoute>;
  selectTab: (tab: AppRootTab) => void;
  capturePromptTab?: () => () => boolean;
} & Pick<ReplyDeliverySettings, 'retention' | 'loadLocalData'>) {
  const appearance = useAssistantAppearance();
  const runtimeActive = useAppRuntimeActive();
  useEffect(
    () => (runtimeActive ? reconcileReplyPrivacy() : undefined),
    [runtimeActive],
  );
  return (
    <ReminderGate
      controller={controller}
      ready={appearance?.ready === true}
      canEnter={appearance?.canEnter}
      selectTab={selectTab}
      capturePromptTab={capturePromptTab}
      {...replySettings}
    />
  );
}

/** Keep the existing inbox alive while preventing late async navigation through a closed gate. */
export function ReminderGate({
  controller,
  ready,
  canEnter,
  selectTab,
  capturePromptTab,
  retention,
  loadLocalData,
}: {
  controller: NavigationController<AppNavigationRoute>;
  ready: boolean;
  canEnter?: () => boolean;
  selectTab: (tab: AppRootTab) => void;
  capturePromptTab?: () => () => boolean;
} & Pick<ReplyDeliverySettings, 'retention' | 'loadLocalData'>) {
  const initial = useContext(StartupInitialEntry);
  const lifecycle = useRef(0);
  useEffect(() => {
    lifecycle.current += 1;
    const observer = subscribeToAppStateChanges(() => {
      lifecycle.current += 1;
    });
    return () => {
      lifecycle.current += 1;
      observer.remove();
    };
  }, [ready, canEnter]);
  const selectTabRef = useRef(selectTab);
  selectTabRef.current = selectTab;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const canEnterRef = useRef(canEnter);
  canEnterRef.current = canEnter;
  const listeners = useMemo(() => new Set<() => void>(), []);
  const arbiter = useMemo(createEntryArbiter, []);
  const currentRun = useRef<(() => boolean) | null>(null);
  const explicitEntryWon = useRef(false);
  const allowed = useMemo(
    () => () =>
      readyRef.current &&
      (canEnterRef.current?.() ?? true) &&
      AppState.currentState === 'active',
    [],
  );
  const capturePromptRoot = useMemo(
    () => () => {
      const epoch = lifecycle.current;
      const tab = capturePromptTab?.();
      return () => lifecycle.current === epoch && allowed() && tab?.() === true;
    },
    [allowed, capturePromptTab],
  );
  const canEnterReply = useMemo(
    () => () => allowed() && (currentRun.current?.() ?? false),
    [allowed],
  );
  const canRestoreEntry = useMemo(
    () => async () => {
      try {
        if (explicitEntryWon.current || (await rootURLBridge.peek()) != null)
          return false;
        return (await nativeReplyNotifications().consumeTarget()) == null;
      } catch {
        return false;
      }
    },
    [],
  );
  const onSettled = useMemo(
    () => () => listeners.forEach(listener => listener()),
    [listeners],
  );
  const subscribeReady = useMemo(
    () => (listener: () => void) => {
      listeners.add(listener);
      const unsubscribe = controller.subscribeEntryAvailability(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
    [controller, listeners],
  );
  const markExplicitEntry = useMemo(
    () => () => {
      explicitEntryWon.current = true;
      initial?.explicit();
    },
    [initial],
  );
  const execute = useMemo(
    () => (work: () => Promise<void>) =>
      arbiter.run(async current => {
        if (!current()) return;
        currentRun.current = current;
        try {
          await work();
        } finally {
          currentRun.current = null;
        }
      }),
    [arbiter],
  );
  const guarded = useMemo<NavigationController<AppNavigationRoute>>(
    () => ({
      ...controller,
      subscribe: listener => {
        listeners.add(listener);
        const unsubscribe = controller.subscribe(listener);
        const unsubscribeAvailability =
          controller.subscribeEntryAvailability(listener);
        return () => {
          listeners.delete(listener);
          unsubscribe();
          unsubscribeAvailability();
        };
      },
      push: name =>
        allowed() && (currentRun.current?.() ?? false)
          ? controller.push(name)
          : null,
      replace: name =>
        allowed() && (currentRun.current?.() ?? false)
          ? controller.replace(name)
          : null,
      commitApprovedRoot: routeKey =>
        allowed() && (currentRun.current?.() ?? false)
          ? controller.commitApprovedRoot(routeKey)
          : false,
      requestTabSwitchDecision: async () => {
        if (!allowed() || !(currentRun.current?.() ?? false)) return 'busy';
        const result = await controller.requestTabSwitchDecision();
        if (!(currentRun.current?.() ?? false)) return 'busy';
        if (result === 'declined') return result;
        return allowed() && (currentRun.current?.() ?? false) ? result : 'busy';
      },
    }),
    [allowed, controller, listeners],
  );
  const openConversationRoot = useMemo(
    () => (routeKey: string) => {
      const owner = currentRun.current;
      if (!allowed() || !owner?.() || !guarded.commitApprovedRoot(routeKey))
        return false;
      // Root publication can synchronously replace the entry owner or close the lock gate.
      if (
        !allowed() ||
        currentRun.current !== owner ||
        !owner() ||
        controller.getSnapshot().routes.length !== 1 ||
        controller.getSnapshot().currentRoute.name !== 'root'
      )
        return false;
      selectTabRef.current('conversation');
      return allowed() && currentRun.current === owner && owner();
    },
    [allowed, controller, guarded],
  );
  useEffect(() => {
    if (ready) listeners.forEach(listener => listener());
  }, [ready, listeners]);
  useEffect(() => () => arbiter.invalidate(), [arbiter]);
  return (
    <>
      <RootURLDeliveryHost
        controller={controller}
        arbiter={arbiter}
        ready={ready}
        canEnter={allowed}
        selectTab={selectTab}
        onApplied={markExplicitEntry}
        onSettled={onSettled}
      />
      <AppointmentReminderDeliveryHost
        controller={guarded}
        openConversationRoot={openConversationRoot}
        retention={retention}
        loadLocalData={loadLocalData}
        canEnterReply={canEnterReply}
        promptAllowed={allowed}
        capturePromptRoot={capturePromptRoot}
        executeReplyEntry={execute}
        subscribeReplyEntryReady={subscribeReady}
        onReplyOpened={markExplicitEntry}
        executeReminderEntry={execute}
        canRestoreEntry={canRestoreEntry}
        onExplicitReminderOpened={markExplicitEntry}
      />
    </>
  );
}
