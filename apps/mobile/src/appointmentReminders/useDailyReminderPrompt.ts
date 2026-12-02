import { useAppRuntimeActive } from '../appEntry/AppRuntimeActivation';
import { useWarmDailyReportMemory } from '../ragConversation/useWarmDailyReportMemory';
import { startConversationReportTurn } from '../ragConversation/startConversationReportTurn';
import { useEffect, useRef } from 'react';
import type { ConversationSessions } from '../ragConversation/conversationSessions';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServices';
import {
  dailyReminderPromptRendezvous,
  mountDailyReminderConversationPrompt,
} from './dailyReminderPromptRendezvous';

export function useDailyReminderPrompt(input: {
  canonical: boolean | undefined;
  rootKey: string;
  store: ConversationSessions;
  isVisible: () => boolean;
  services: Pick<AiFeatureServices, 'dailyReport' | 'sendRagMessage'>;
}) {
  const { canonical, rootKey, store } = input;
  const enabled = useAppRuntimeActive();
  const latest = useRef(input);
  latest.current = input;
  useWarmDailyReportMemory(
    enabled && canonical === true && Boolean(input.services.dailyReport),
  );
  useEffect(() => {
    if (!enabled || !canonical) return;
    const rendezvous = dailyReminderPromptRendezvous(store);
    const detach = mountDailyReminderConversationPrompt(
      store,
      rootKey,
      () => latest.current.canonical === true && latest.current.isVisible(),
      () =>
        latest.current.services.dailyReport
          ? latest.current.services.sendRagMessage
          : undefined,
    );
    const unsubscribe = store.subscribe(rendezvous.drain);
    return () => {
      unsubscribe();
      detach();
    };
  }, [canonical, enabled, rootKey, store]);
  useEffect(() => {
    if (enabled && canonical) dailyReminderPromptRendezvous(store).drain();
  });
  return () => {
    const { services, isVisible } = latest.current;
    if (enabled && services.dailyReport)
      startConversationReportTurn(
        store,
        isVisible,
        services.sendRagMessage,
        undefined,
        'direct-user-tap',
      );
  };
}
