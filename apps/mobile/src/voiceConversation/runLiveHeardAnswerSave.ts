import {
  runOwnedLiveGraphTool,
  type LocalActionTool,
} from '@orot/agent-runtime';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { conversationToolIds as ids } from '../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../conversationTools/generatedSaveDeclarations';
import { t } from '../i18n';
import type { CallAnswerTarget } from './heardCallAnswer';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { bindLiveSaveConfirmation } from './liveSaveConfirmation';
import type { runLiveStoredSave } from './runLiveStoredSave';

type Input = Parameters<typeof runLiveStoredSave>[0] & {
  readonly answer: Extract<CallAnswerTarget, { kind: 'heard' }>;
};

const declared = generatedSaveDeclaration(ids.answer)!;

/** Save the answer the user just heard on this call. The text is the app's own
 * caption record: the user approves that exact text on screen and storage keeps
 * the same string. The model's argument only says that a save was asked for. */
export async function runLiveHeardAnswerSave(
  input: Input,
): Promise<LiveSaveOutcome> {
  const { graph, conversation, confirm, answer } = input;
  const { uncertain } = input.saves;
  const { call, data } = input.save;
  const { workflow, signal, utterance } = graph;
  if (!conversation || !confirm) return 'not_saved';
  const { text } = answer;
  const id = `heard-answer:${call.callId}:${answer.order}:${fingerprint(text)}`;
  if (uncertain.has(id)) return 'unknown';
  const { store, sessionId } = conversation;
  const approval = bindLiveSaveConfirmation({
    signal,
    current: () =>
      graph.current() &&
      utterance.current() &&
      store.treatment.isActive(sessionId) === true,
    confirm,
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
    authorize: (_, operation) => approval.confirmHistorySave(text, operation),
    async execute({ signal: operation }) {
      const storage = await data.openConversationArtifactStorage?.();
      if (!storage) throw new Error('The answer store is unavailable.');
      // A new conversation has no stored session until something is saved in it.
      const lease = await store.treatment.begin(sessionId, operation);
      dispatched = true;
      saved = await storage.saveHeardCallAnswer({
        id,
        owner: lease,
        answer: text,
        current: () => {
          const now = store.treatment.lease(sessionId);
          return (
            !operation.aborted &&
            approval.current() &&
            now?.id === lease.id &&
            now.version === lease.version
          );
        },
      });
      return { items: [], coverage: [], conflicts: [] };
    },
  };
  try {
    await runOwnedLiveGraphTool({
      ...graph,
      current: approval.current,
      workflow: {
        ...workflow,
        actions: [action],
        confirmTerminalLocalAction: async () =>
          saved
            ? {
                committed: true,
                value: {
                  answer: t('historyDisplay.savedConversationMemory'),
                  answerKind: 'conversation' as const,
                },
              }
            : undefined,
        beforeLocalAction: approval.guard(workflow.beforeLocalAction),
      },
    });
  } catch {
    // The receipt below, not the failure, decides what may be claimed.
  } finally {
    approval.dispose();
  }
  if (saved) return 'saved';
  if (!dispatched) return 'not_saved';
  uncertain.add(id);
  return 'unknown';
}
