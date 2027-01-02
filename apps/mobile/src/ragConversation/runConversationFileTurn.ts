import {
  currentFileConversationSender,
  matchesCurrentLocalFileDraft,
  type LocalFileDraftSnapshot,
} from './currentFileConversationTurn';
import { t } from '../i18n';
import { fileSendErrorCopy } from './conversationFileErrorCopy';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { selectedFileTransfer } from '../agent/execution/selectedFileConsentScope';
import type {
  ConversationFileGrant,
  ConversationFileRoute,
} from './conversationFileTurnTypes';
import {
  consumeVerifiedConversationFile,
  consumeVerifiedLocalFileText,
  type ConversationFileReceipt,
} from './conversationFileNativeModule';
import type { ConversationFileRead } from './conversationFileReadValidation';
import type { RagConversationFailureKind } from './outcome';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { personReturned } from './personReturned';
import type {
  ConversationSender,
  ConversationSessions,
} from './conversationSessionTypes';

export type ConversationFileTurnResult =
  | { readonly status: 'answer'; readonly text: string }
  | { readonly status: 'failure'; readonly kind: RagConversationFailureKind }
  | {
      readonly status:
        | 'busy'
        | 'cancelled'
        | 'route_changed'
        | 'missing_settings_consent'
        | 'unavailable'
        | 'unreadable'
        | 'size_exceeded'
        | 'no_evidence'
        | 'insufficient';
    };

/**
 * One question about one file, through the same Conversation sender as typed
 * text. An answered turn is saved like a typed one, whichever model answers it:
 * the question, the answer and the file's name. The file and its text are never
 * saved, retried or repeated in a later question.
 */
export async function runConversationFileTurn(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly draftKey: string;
  readonly draft: LocalFileDraftSnapshot;
  readonly receipt: ConversationFileReceipt;
  readonly selectedLabel: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly onConsumed: () => void;
  readonly send: ConversationScreenProps['onSend'];
  readonly route: ConversationFileRoute;
  /** Absent only when the selected model keeps the file on the device. */
  readonly grant?: ConversationFileGrant;
}): Promise<ConversationFileTurnResult> {
  const { store, id, signal, receipt, route, grant } = input;
  const permitted = () => route.current() && grant?.current() !== false;
  const owned = () => !signal.aborted && input.isCurrent();
  const current = () => owned() && permitted();
  let consumed = false;
  let requested = false;
  // A person's own stop stays silent. Losing the model or the consent is told
  // to them, and after the single-use read the file has to be chosen again.
  const interrupted = (): ConversationFileTurnResult => ({
    status:
      !owned() || permitted()
        ? 'cancelled'
        : consumed
          ? 'unavailable'
          : route.current()
            ? 'missing_settings_consent'
            : 'route_changed',
  });
  const confirmProtection = bindLocalProtectedDataGeneration();
  if (!confirmProtection) return { status: 'unavailable' };
  // iOS proves the protection only in front. While the app is away the turn
  // waits for the person; a lock in between still ends it.
  const canRead = async (live: () => boolean) => {
    await personReturned(store.directPhotoDrafts, signal);
    return confirmProtection(live);
  };
  const session = () =>
    store.getSnapshot().sessions.find(item => item.id === id);
  const draft = input.draft.text;
  const ownsDraft = () => matchesCurrentLocalFileDraft(session(), input.draft);
  const question = draft.trim() || input.selectedLabel;
  const attachedName = receipt.name ? { name: receipt.name } : {};
  if (
    !current() ||
    !ownsDraft() ||
    !(await canRead(() => current() && ownsDraft())) ||
    !ownsDraft()
  )
    return interrupted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  // Also ends a request that is already running when the consent is withdrawn.
  const lost = () => {
    if (!permitted()) abort();
  };
  const stops = [route.subscribe(lost), grant?.subscribe(lost)];
  let result: ConversationFileTurnResult | undefined;
  let saved = false;
  const sender: ConversationSender = async (
    submitted,
    previous,
    storeSignal,
    observer,
  ) => {
    const live = () =>
      !controller.signal.aborted && !storeSignal?.aborted && current();
    storeSignal?.addEventListener('abort', abort, { once: true });
    try {
      if (submitted !== question || !(await canRead(live)))
        return { status: 'unavailable' };
      const read =
        selectedFileTransfer(route.selected) === 'original'
          ? consumeVerifiedConversationFile
          : consumeVerifiedLocalFileText;
      const extracted: ConversationFileRead = await read(
        input.draftKey,
        receipt,
        controller.signal,
      );
      consumed = extracted.status !== 'busy';
      // The original is single-use, also when its Send ended during the read.
      if (consumed) input.onConsumed();
      if (!(await canRead(live))) return { status: 'unavailable' };
      if (extracted.status !== 'available') {
        result = extracted;
        return { status: 'unavailable' };
      }
      const save = observer?.onRetentionCandidate;
      const answer = await input.send(
        draft.trim() ? submitted : t('ragConversation.file.readSelected'),
        previous,
        controller.signal,
        {
          ...observer,
          inputOrigin: 'composer',
          beforeModelRequest() {
            if (observer?.beforeModelRequest?.() === false) return false;
            requested = true;
            return true;
          },
          onRetentionCandidate:
            save &&
            (async (candidate, saveSignal) => {
              await save(
                {
                  ...candidate,
                  // The question as shown. The file's name joins here, after
                  // the model's part of the turn has ended.
                  question,
                  ...(candidate.attachedFile
                    ? {
                        attachedFile: {
                          ...candidate.attachedFile,
                          ...attachedName,
                        },
                      }
                    : {}),
                },
                saveSignal,
              );
              saved = true;
            }),
          selectedLocalFile: {
            sourceId: receipt.id,
            mediaType: receipt.mediaType,
            contentHash: extracted.contentHash,
            sections: extracted.sections,
            ...(extracted.original ? { original: extracted.original } : {}),
            route,
            ...(grant ? { grant } : {}),
            signal: controller.signal,
            isCurrent: live,
            protectedCurrent: () => canRead(live),
            // The source outlives the turn. `canRead` ends for good at the first
            // lock, so each press binds its own check and opens after an unlock.
            citationProtection: async viewCurrent =>
              (await bindLocalProtectedDataGeneration()?.(viewCurrent)) ===
              true,
          },
        },
      );
      // Nothing after the save can take the saved answer back.
      if (!saved && !(await canRead(live)))
        return { status: 'failure', kind: 'stale_evidence' };
      result =
        answer.status === 'answer'
          ? { status: 'answer', text: answer.answer }
          : answer.status === 'no_evidence' || answer.status === 'insufficient'
            ? { status: answer.status }
            : !requested
              ? // Nothing went out, but the single-use read is spent.
                { status: 'unavailable' }
              : answer.status === 'failure'
                ? answer.kind === 'cancelled'
                  ? { status: 'cancelled' }
                  : { status: 'failure', kind: answer.kind }
                : { status: 'failure', kind: 'unavailable' };
      return answer;
    } catch (error) {
      // A file that never went out and a failed answer have different recovery.
      if (live())
        result = requested
          ? { status: 'failure', kind: 'unavailable' }
          : { status: 'unavailable' };
      throw error;
    } finally {
      storeSignal?.removeEventListener('abort', abort);
    }
  };
  try {
    const fileSender = currentFileConversationSender(sender, {
      ...input.draft,
      // A request that never went out is explained by the file composer
      // when it has a specific notice. Keep ordinary failure handling after
      // the model request was admitted, and preserve the existing retired owner.
      ended: () =>
        !owned() ||
        (!requested &&
          result !== undefined &&
          fileSendErrorCopy(result) !== undefined),
      attachedFile: {
        ...attachedName,
        mediaType: receipt.mediaType,
        cited: false,
      },
    });
    if (draft.trim()) await store.send(id, fileSender);
    else await store.sendPrompt(id, question, fileSender);
    return result ?? interrupted();
  } finally {
    stops.forEach(stop => stop?.());
    signal.removeEventListener('abort', abort);
  }
}
