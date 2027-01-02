import type { LocalActionTool } from '@orot/agent-runtime';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { conversationToolIds as ids } from '../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../conversationTools/generatedSaveDeclarations';
import type { CallAnswerTarget } from './heardCallAnswer';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { savedBookmarkId } from '../memory/savedBookmarkIds';
import { admitConversationSave } from './liveSaveAdmission';
import { noteKeptOnCall } from './noteKeptOnCall';
import { UnwrittenSaveError } from '../storage/unwrittenSave';
import { runLiveSaveAction } from './runLiveSaveAction';
import type { runLiveStoredSave } from './runLiveStoredSave';

type Input = Parameters<typeof runLiveStoredSave>[0] & {
  readonly answer: Extract<CallAnswerTarget, { kind: 'heard' }>;
};

const declared = generatedSaveDeclaration(ids.answer)!;

/** Save the answer the user just heard on this call. The text is the app's own
 * caption record, and storage keeps the same string. The model's argument only says that a save was asked for. */
export async function runLiveHeardAnswerSave(
  input: Input,
): Promise<LiveSaveOutcome> {
  const { graph, conversation, answer } = input;
  const { uncertain } = input.saves;
  const { call, data } = input.save;
  if (!conversation) return 'not_saved';
  const { text } = answer;
  const id = `heard-answer:${call.callId}:${answer.order}:${fingerprint(text)}`;
  if (uncertain.has(id)) return 'unknown';
  const { store, sessionId } = conversation;
  const admission = admitConversationSave({
    graph,
    conversation,
    protectedDataAvailable: input.protectedDataAvailable,
  });
  let dispatched = false;
  let saved = false;
  const action: LocalActionTool = {
    id: ids.answer,
    version: '1',
    completion: 'host_terminal',
    description: declared.description,
    inputSchema: declared.parameters,
    parseInput: value =>
      acceptsGeneratedSaveTarget(ids.answer, value)
        ? { target: declared.parameters.properties.target.enum[0] }
        : undefined,
    authorize: admission.reprove,
    async execute({ signal: operation }) {
      const storage = await data.openConversationArtifactStorage?.();
      if (!storage) throw new Error('The answer store is unavailable.');
      // A new conversation has no stored session until something is saved in it.
      const lease = await store.treatment.begin(sessionId, operation);
      dispatched = true;
      const write = storage.saveHeardCallAnswer({
        id,
        owner: lease,
        answer: text,
        current: () => {
          const now = store.treatment.lease(sessionId);
          return (
            !operation.aborted &&
            admission.current() &&
            now?.id === lease.id &&
            now.version === lease.version
          );
        },
      });
      saved = await write.catch(error => {
        // An interrupted save is reported as it was left: the writer refused it
        // before the commit. Without an interruption the result stays careful.
        if (operation.aborted && error instanceof UnwrittenSaveError)
          dispatched = false;
        throw error;
      });
      return { items: [], coverage: [], conflicts: [] };
    },
  };
  await runLiveSaveAction({ graph, admission, action, saved: () => saved });
  if (!saved && dispatched) uncertain.add(id);
  const outcome = saved ? 'saved' : dispatched ? 'unknown' : 'not_saved';
  await noteKeptOnCall(
    input.save,
    conversation,
    outcome,
    savedBookmarkId('answer', id),
  );
  return outcome;
}
