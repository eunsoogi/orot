import type { LocalActionTool } from '@orot/agent-runtime';
import {
  changeDeclaration,
  readProposedChange,
} from '../conversationTools/changeDeclaration';
import { asksToRemember } from '../manualHistory/asksToRemember';
import {
  proposedConversationChange,
  type ConversationChangeTarget,
} from '../memory/conversationChangeText';
import { refusesToKeep } from '../memory/statementMeaning';
import type { LiveChangeWatch } from './liveChangeWatch';
import type { ConversationChangeSource } from '../storage/conversationChangeSources';
import { deviceUnlocked } from './unlockedDevice';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { admitConversationSave, callRequestId } from './liveSaveAdmission';
import { runLiveSaveAction } from './runLiveSaveAction';
import type {
  LiveStoredSave,
  LiveStoredSaveResult,
  runLiveStoredSave,
} from './runLiveStoredSave';

/** One admitted change, with every line the app transcribed for this user on
 * this call, oldest first. */
export type LiveChange = LiveStoredSave &
  Readonly<{
    lines: readonly string[];
    batch?: NonNullable<ConversationChangeSource['call']>['batch'];
    prior?: NonNullable<ConversationChangeSource['call']>['prior'];
    /** The stored item behind an evidence ID of an earlier result of the call. */
    lookedUp?: (evidenceId: string) => ConversationChangeTarget['evidence'];
    change?: LiveChangeWatch;
  }>;

type Input = Omit<Parameters<typeof runLiveStoredSave>[0], 'save'> & {
  readonly save: LiveChange;
};

/** Keep, change or remove what the user said on this call, at once. The model
 * only points at words: the app finds them in its own transcript, and the same
 * checks as for a written message decide what is stored. */
export async function runLiveChange(
  input: Input,
): Promise<LiveStoredSaveResult> {
  const { graph, conversation, saves } = input;
  const { call, data, lines, lookedUp } = input.save;
  const { utterance } = graph;
  input.save.change?.reached();
  const settled = (outcome: LiveSaveOutcome) =>
    ({ status: 'stored_save', call, outcome }) as const;
  const fields = readProposedChange(JSON.parse(call.args));
  if (!fields) return settled('nothing_to_save');
  const spoken = utterance.kind === 'app-finalized' ? utterance.request : '';
  // The reply to this request is about the change, so a later "save that answer"
  // must not mean it. The reply to a line nobody asked to save is an answer.
  if (fields.action !== 'save' || asksToRemember(spoken))
    await saves.answerAtRequest();
  const write = data.changeMemoriesAndRecords;
  if (
    !write ||
    !conversation ||
    !spoken ||
    (fields.action === 'save' && refusesToKeep(spoken))
  )
    return settled('not_saved');
  const { store, sessionId } = conversation;
  const admission = admitConversationSave({
    graph,
    conversation,
    protectedDataAvailable: input.protectedDataAvailable,
  });
  let outcome: LiveSaveOutcome = 'not_saved';
  let writing: ReturnType<typeof write> | undefined;
  const action: LocalActionTool = {
    id: changeDeclaration.name,
    version: '1',
    completion: 'host_terminal',
    description: changeDeclaration.description,
    inputSchema: changeDeclaration.inputSchema,
    parseInput: value => readProposedChange(value) && fields,
    authorize: admission.reprove,
    async execute({ signal: operation }) {
      // A new conversation has no stored session until something is saved in it.
      const lease = await store.treatment.begin(sessionId, operation);
      // From here only the store knows what became of the change.
      outcome = 'unknown';
      const changing = write(
        {
          requestId: callRequestId(call.callId),
          sessionId: lease.id,
          question: spoken,
          call: {
            sessionVersion: lease.version,
            lines,
            batch: input.save.batch,
            prior: input.save.prior,
            current: () => {
              const now = store.treatment.lease(sessionId);
              return (
                !operation.aborted &&
                admission.current() &&
                now?.id === lease.id &&
                now.version === lease.version
              );
            },
          },
        },
        [proposedConversationChange(fields, lookedUp?.(fields.target))],
      );
      writing = changing;
      const [result] = await changing;
      outcome =
        result === 'done'
          ? 'saved'
          : result === 'nothing'
            ? 'nothing_to_save'
            : 'not_saved';
      return { items: [], coverage: [], conflicts: [] };
    },
  };
  await runLiveSaveAction({
    graph,
    admission,
    action,
    saved: () => outcome === 'saved',
  });
  // A cancelled call ends the run while the store still works. What the store
  // did is known a moment later, so say that instead of "unknown".
  const result = await writing?.catch(() => undefined);
  // The call ended before the store was asked, or the store could not even say
  // that it failed. The line then follows as soon as the device lets it.
  const undecided = writing
    ? result
      ? result[0] === 'unwritten'
      : !(await deviceUnlocked())
    : true;
  if (undecided) input.save.change?.lost();
  return settled(outcome);
}
