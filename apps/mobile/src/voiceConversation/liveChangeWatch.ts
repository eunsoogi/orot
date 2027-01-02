import type { LiveToolCall } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { storedChangeTarget } from '../aiFeatures/integration/storedChangeTarget';
import {
  changeDeclaration,
  readProposedChange,
} from '../conversationTools/changeDeclaration';
import {
  proposedConversationChange,
  type ConversationChangeTarget,
} from '../memory/conversationChangeText';
import { refusesToKeep } from '../memory/statementMeaning';
import type { LiveConversation } from './liveGeneratedTargets';
import { callRequestId } from './liveSaveAdmission';
import type { LiveSpokenRequests } from './liveSpokenRequests';
import type { LiveCommonBatch } from './nativeLiveCommonConversation';
import { unlockedDevice } from './unlockedDevice';
import { isLiveSaveTool } from './liveSaveCatalog';
import { noteKeptOnCall } from './noteKeptOnCall';

/** One change that the call model asked for, with the words behind it. */
export type LostLiveChange = Readonly<{
  call: LiveToolCall;
  words?: Readonly<{
    spoken: string;
    lines: readonly string[];
    lookedUp: (evidenceId: string) => ConversationChangeTarget['evidence'];
  }>;
  openData: () => Promise<AiFeatureLocalData>;
}>;

/** Follows one change until the store decides about it. */
export type LiveChangeWatch = Readonly<{
  /** The call has a turn for it. */
  admitted(): void;
  /** Its save runs, and from here only that save knows whether it was lost. */
  reached(): void;
  /** It cannot reach the store any more. */
  lost(): void;
  /** Nothing prepares it any more. Without a turn it is lost. */
  prepared(): void;
}>;

export function followPreparation(
  work: Promise<unknown>,
  change: LiveChangeWatch | undefined,
) {
  work.catch(() => undefined).finally(change?.prepared);
}

/** Watches the changes of one call, so none of them ends without a word when
 * the call is muted, over or replaced, or the device is locked. */
export function watchLiveChanges(
  input: Pick<LostLiveChange, 'openData'> & {
    readonly registry: LocalEvidenceReferenceRegistry;
    readonly spoken?: Pick<LiveSpokenRequests, 'finalize'>;
  },
  onLost?: (change: LostLiveChange) => void,
) {
  const seen = new Set<string>();
  /** `retirement` is absent when the call could not take the request at all. */
  return (
    batch: LiveCommonBatch,
    retirement?: AbortSignal,
    refused = false,
  ): LiveChangeWatch | undefined => {
    const call = batch.calls[0];
    const saysWords = call?.name === changeDeclaration.name;
    if (
      !onLost ||
      !call ||
      !isLiveSaveTool(call.name) ||
      (refused && !saysWords) ||
      seen.has(call.challengeId)
    )
      return;
    seen.add(call.challengeId);
    const said = saysWords
      ? input.spoken?.finalize(batch.owner, new AbortController().signal)
      : undefined;
    if (saysWords && !said) return;
    let open = true;
    let hasTurn = false;
    let running = false;
    const lost = () => {
      if (!open) return;
      open = false;
      onLost({
        call,
        words: said && {
          spoken: said.utterance.request,
          lines: said.lines,
          lookedUp: id => storedChangeTarget(id, input.registry),
        },
        openData: input.openData,
      });
    };
    if (retirement)
      retirement.addEventListener('abort', () => !running && lost(), {
        once: true,
      });
    else lost();
    return {
      admitted: () => (hasTurn = true),
      reached: () => (running = true),
      lost,
      prepared: () => !hasTurn && lost(),
    };
  };
}

/** Writes that this change was not carried out, into the text of the call. The
 * store decides as for any other change whether there is something to say, and
 * writes nothing for a conversation that was deleted meanwhile. */
export async function noteLostLiveChange(
  { call, words, openData }: LostLiveChange,
  conversation: LiveConversation | undefined,
) {
  if (!words)
    return noteKeptOnCall({ call, openData }, conversation, 'not_saved');
  const { spoken, lines, lookedUp } = words;
  const fields = readProposedChange(JSON.parse(call.args));
  if (
    !fields ||
    !conversation ||
    (fields.action === 'save' && refusesToKeep(spoken))
  )
    return;
  const { store, sessionId } = conversation;
  const stored = store.savedReportLease(sessionId);
  await unlockedDevice();
  const lease =
    stored ??
    (await store.treatment.begin(sessionId, new AbortController().signal));
  const data = await openData();
  await data.changeMemoriesAndRecords?.(
    {
      requestId: callRequestId(call.callId),
      sessionId: lease.id,
      question: spoken,
      // The call lost it, so nothing may be stored any more.
      call: { sessionVersion: lease.version, lines, current: () => false },
    },
    [proposedConversationChange(fields, lookedUp(fields.target))],
  );
}
