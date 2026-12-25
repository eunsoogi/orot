import { requireLocalVoiceProcessing } from '../voiceSettings/voiceSettingsStore';
import { AppState } from 'react-native';
import type { VoiceTranscriptLine } from './VoiceTranscriptViewport';
import type { RefObject } from 'react';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import type { ConversationScreenProps } from '../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../ragConversation/conversationSessionTypes';
import {
  hasPendingFailedReportEntry,
  releaseFailedReportEntry,
} from '../ragConversation/attemptedPossibilityEntry';
import { conversationEntryForSession } from '../ragConversation/useConversationEntryIntent';
import { todayIdentity } from '../aiFeatures/integration/dailyReportTodayIdentity';
import { semanticReportBookmarkSender } from '../ragConversation/semanticReportBookmarkSender';
import { confirmSpokenSave } from './liveSaveConfirmation';
import { entryIntentSender } from '../ragConversation/entryIntentSender';
import type { VoiceConversationDependencies } from './createVoicePorts';

export interface ConversationVoiceProps {
  readonly store: ConversationSessions;
  readonly sessionId: number;
  readonly busy: boolean;
  readonly photoPending: boolean;
  readonly isEntryCurrent?: (() => boolean) & {
    readonly routeOwnsDraft?: () => boolean;
  };
  readonly selectionRevision: number;
  readonly liveCommonTools?: import('./liveCommonConversationRun').LiveCommonConversationPort;
  readonly resolveSelectedAi: () => Promise<SelectedAiResolution>;
  readonly onSend: ConversationScreenProps['onSend'];
}
export type VoiceSelection = Extract<SelectedAiResolution, { status: 'ready' }>;
export type SelectionBinding = {
  value: VoiceSelection;
  revision: number;
  sessionId: number;
};
type Owned = {
  turnId: string;
  handle: ReturnType<ConversationSessions['sendOwnedPrompt']>;
};

/** Keeps the approved selection bound through the existing request's durable completion. */
export function conversationVoiceDependencies(input: {
  native: VoiceConversationDependencies['native'];
  latest: RefObject<ConversationVoiceProps>;
  selected: RefObject<SelectionBinding | null>;
  owned: RefObject<Owned | null>;
  isSystemCallActive?: () => boolean;
  transcript?: (line: VoiceTranscriptLine) => void;
}): VoiceConversationDependencies {
  const { latest, selected, owned } = input;
  const transcript = (line: VoiceTranscriptLine) => {
    try {
      input.transcript?.(line);
    } catch {
      // Ephemeral display cannot cancel a request or change a committed answer.
    }
  };
  const current: VoiceConversationDependencies['isCurrent'] = identity => {
    const value = selected.current;
    const live = latest.current;
    const snapshot = live.store.getSnapshot();
    const session = snapshot.sessions.find(
      item => item.id === identity.sessionId,
    );
    const phase = AppState.currentState;
    const systemCallActive =
      phase !== 'active' && input.isSystemCallActive?.() === true;
    // Only a current CallKit activation can use route ownership without the
    // foreground action gate. Selection and stored consent still apply.
    const entry = systemCallActive
      ? (live.isEntryCurrent?.routeOwnsDraft ?? live.isEntryCurrent)
      : live.isEntryCurrent;
    return Boolean(
      value &&
      value.sessionId === identity.sessionId &&
      value.value.provider.id === identity.providerId &&
      value.revision === live.selectionRevision &&
      live.sessionId === identity.sessionId &&
      snapshot.activeId === identity.sessionId &&
      session &&
      !session.quarantined &&
      !session.restoring &&
      !session.restoreFailed &&
      !session.retryingSave &&
      !(session.restoreAfterRetry && session.unsavedCount) &&
      (entry?.() ?? true) &&
      (phase !== 'background' || systemCallActive),
    );
  };
  return {
    native: input.native,
    language: 'ko-KR',
    isCurrent: current,
    photoPending: id =>
      latest.current.sessionId !== id ||
      latest.current.photoPending ||
      latest.current.store.photoDrafts.get(id).status !== 'empty',
    async authorize(identity, signal) {
      const stillCurrent = () => !signal.aborted && current(identity);
      if (!stillCurrent()) throw new Error('Voice call is no longer current');
      if (!(await requireLocalVoiceProcessing())) return false;
      const result = await latest.current.resolveSelectedAi();
      const approved = selected.current?.value;
      if (
        !stillCurrent() ||
        !approved ||
        result.status !== 'ready' ||
        result.provider.id !== approved.provider.id ||
        result.modelId !== approved.modelId
      )
        throw new Error('Voice selection changed');
      return true;
    },
    async submit(identity, text, signal) {
      const live = latest.current;
      const approved = selected.current?.value;
      if (!approved || signal.aborted || !current(identity))
        throw new Error('Voice selection changed');
      const foreground = AppState.currentState === 'active';
      if (
        !foreground &&
        hasPendingFailedReportEntry(live.store, identity.sessionId)
      )
        throw new Error('Voice report action requires foreground ownership');
      const released =
        foreground && releaseFailedReportEntry(live.store, identity.sessionId);
      transcript({ id: `${identity.turnId}:user`, role: 'user', text });
      const entry = conversationEntryForSession(live.store, identity.sessionId);
      const today = released ? todayIdentity() : null;
      // Bind what the conversation shows now, as the composer does on Send.
      const bound = semanticReportBookmarkSender(
        live.store,
        identity.sessionId,
        live.isEntryCurrent,
        live.onSend,
      );
      const send = entryIntentSender(
        live.store,
        identity.sessionId,
        bound.send,
      );
      const handle = live.store.sendOwnedPrompt(
        identity.sessionId,
        { spokenQuestion: text },
        (question, history, requestSignal, observer) =>
          send(question, history, requestSignal, {
            ...observer,
            ...(released && AppState.currentState === 'active'
              ? {
                  modelTemplateAdmission: {
                    today,
                    releasedVoiceReport: true,
                    current: () =>
                      !requestSignal?.aborted &&
                      !signal.aborted &&
                      AppState.currentState === 'active' &&
                      selected.current?.value === approved &&
                      current(identity) &&
                      conversationEntryForSession(
                        live.store,
                        identity.sessionId,
                      ) === entry,
                  },
                }
              : {}),
            spokenRequest: true,
            confirmHistorySave: confirmSpokenSave(
              observer?.confirmHistorySave,
              () => current(identity),
            ),
            expectedVoiceSelection: {
              providerId: approved.provider.id,
              modelId: approved.modelId,
            },
          }),
      );
      owned.current = { turnId: identity.turnId, handle };
      if (signal.aborted) handle.cancel();
      const result = await handle.completion.finally(bound.close);
      if (owned.current?.handle === handle) owned.current = null;
      if (
        (result.status !== 'completed' && result.status !== 'save_reply') ||
        signal.aborted ||
        !current(identity)
      )
        throw new Error('Voice answer unavailable');
      transcript({
        id: `${identity.turnId}:assistant`,
        role: 'assistant',
        text: result.answer,
      });
      return result.answer;
    },
    async cancel(identity) {
      if (owned.current?.turnId !== identity.turnId) return;
      const handle = owned.current.handle;
      handle.cancel();
      // New voice turns must not replace the owned handle while cancellation is still settling.
      await handle.completion;
      if (owned.current?.handle === handle) owned.current = null;
    },
  };
}
