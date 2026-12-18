import { canDiscloseSelectedFile } from '../agent/execution/selectedFileConsentScope';
import {
  createConversationSelectedFileSend,
  type ConversationSelectedFileOutcome,
} from '../aiFeatures/integration/sendConversationSelectedFile';
import { directFilePort } from '../providers/directFilePort';
import {
  consumeVerifiedConversationFile,
  type ConversationFileReceipt,
} from './conversationFileNativeModule';
import { ownConversationFileDraft } from './conversationFileDraftOwner';
import { conversationSelectedFilePorts } from './conversationSelectedFileAuthorization';
import type { ConversationSessions } from './conversationSessionTypes';

export type DispatchConversationFileResult =
  | ConversationSelectedFileOutcome
  | { readonly status: 'missing_settings_consent' };

/**
 * Runs the production selected-file transfer pipeline for one staged draft:
 * 1) verify live recipient supports typed document payloads (no silent conversion),
 * 2) verify durable Settings `conversation_selected_file` consent,
 * 3) run per-send confirmation, one-time native byte consumption, and document transport.
 */
export async function dispatchConversationFileSend(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly draftKey: string;
  readonly receipt: ConversationFileReceipt;
  readonly selectedLabel: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly onConsumed: () => void;
  readonly ports?: typeof conversationSelectedFilePorts;
}): Promise<DispatchConversationFileResult> {
  const {
    store,
    id,
    draftKey,
    receipt,
    selectedLabel,
    signal,
    isCurrent,
    onConsumed,
    ports = conversationSelectedFilePorts,
  } = input;
  const current = () => !signal.aborted && isCurrent();
  if (!current()) return { status: 'cancelled' };

  const session = () =>
    store.getSnapshot().sessions.find(item => item.id === id);
  const rawDraft = session()?.draft ?? '';
  const prompt = rawDraft.trim();
  const question = prompt || selectedLabel;

  const authorization = await ports.authorization();
  if (!current()) return { status: 'cancelled' };
  if (
    !authorization ||
    !directFilePort(authorization.selected.provider) ||
    !canDiscloseSelectedFile(authorization.selected.option)
  ) {
    return { status: 'unsupported_model' };
  }

  const grant = await ports.grant(authorization.selected, signal);
  if (!current() || !authorization.current()) return { status: 'cancelled' };
  if (!grant || !grant.current()) {
    return { status: 'missing_settings_consent' };
  }

  let outcome: ConversationSelectedFileOutcome = { status: 'cancelled' };
  let answered = false;
  const sender = async (
    submitted: string,
    _history: readonly unknown[],
    storeSignal?: AbortSignal,
  ) => {
    // Session preparation may have yielded after the user changed the question.
    if (submitted !== question) return { status: 'unavailable' as const };
    // Ownership is only this composer turn. The route and the Settings grant are
    // checked separately: a saved model change lapses both, and the user should
    // learn the route changed, while a replaced turn or unmount stays silent.
    const stillCurrent = () => current() && !storeSignal?.aborted;
    const run = createConversationSelectedFileSend({
      selected: authorization.selected,
      fileExtension: receipt.mediaType === 'application/pdf' ? 'pdf' : 'txt',
      mediaType: receipt.mediaType,
      byteCount: receipt.byteCount,
      prompt,
      signal,
      isCurrent: stillCurrent,
      isRouteCurrent: authorization.current,
      isConsentCurrent: grant.current,
      readVerifiedOriginal: () =>
        consumeVerifiedConversationFile(draftKey, receipt),
      subscribeInvalidation: listener => {
        const stopAuth = authorization.subscribe(listener);
        const stopGrant = grant.subscribe(listener);
        storeSignal?.addEventListener('abort', listener, { once: true });
        return () => {
          stopAuth();
          stopGrant();
          storeSignal?.removeEventListener('abort', listener);
        };
      },
      confirm: ports.confirm,
      ...(store.mediaTools
        ? {
            tools: (toolSignal: AbortSignal, toolTurns: boolean) =>
              store.mediaTools!({
                selected: authorization.selected,
                signal: toolSignal,
                toolTurns,
              }),
          }
        : {}),
    });
    outcome = await run();
    if (outcome.status === 'answer') {
      answered = true;
      onConsumed();
      return {
        status: 'answer' as const,
        answer: outcome.text,
        // Sources of facts a tool returned, shown as in a typed turn.
        citations: outcome.citations ?? [],
      };
    }
    if (outcome.status === 'unavailable') onConsumed();
    // An old completion must not stop a replacement turn in the same session.
    if (!storeSignal?.aborted) store.cancel(id);
    return { status: 'unavailable' as const };
  };
  if (session()?.draft !== rawDraft) return { status: 'cancelled' };
  if (!prompt) store.setDraft(id, selectedLabel);
  // Trimming applies only to the sent text; the turn owns the exact draft.
  const draft = ownConversationFileDraft(store, id, question, rawDraft);
  try {
    await store.send(id, sender);
  } finally {
    draft.settle(answered);
  }
  return outcome;
}
