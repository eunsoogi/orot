import { statementSaveDeclaration } from '../../conversationTools/statementSaveDeclarations';
import type { LocalActionTool } from '@orot/agent-runtime';
import { t } from '../../i18n';
import {
  createApprovedSaveSession,
  type ApprovedSaveSession,
} from '../../ragConversation/carryOutApprovedSave';
import type { ConversationHistorySave } from '../../storage/conversationHealthHistory';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { FreshConversationHistory } from './freshConversationDialogue';
import type { AiFeatureLocalData } from './localData';
import { observeAnswerMemoryProviderOwner } from './conversationAnswerMemoryProviderOwner';
import {
  priorAuthoredCandidates,
  priorAuthoredMemoryAvailable,
} from './conversationSaveAvailability';

const declared = statementSaveDeclaration('remember-prior-user-statement')!;
const id = declared.name;
const version = '1';
type Operation = NonNullable<Parameters<LocalActionTool['authorize']>[2]>;

export function conversationPriorAuthoredMemoryAction(input: {
  readonly data: AiFeatureLocalData;
  readonly observer: RagConversationObserver;
  readonly question: string;
  readonly history: FreshConversationHistory;
  readonly currentHistory?: () => FreshConversationHistory;
  readonly runId: string;
}) {
  const { data, observer, question, history, runId } = input;
  const model = observer.expectedConversationModel;
  const owner = observer.templateProposalOwner;
  const session = observer.retentionSession;
  const requestId = observer.retentionRequestId;
  const confirm = observer.confirmHistorySave;
  const save = data.saveConversationHistory;
  const recover = data.recoverConversationHistoryResult;
  if (
    !priorAuthoredMemoryAvailable({ data, observer, history }) ||
    !model ||
    !owner ||
    !session ||
    !requestId ||
    !confirm ||
    !save ||
    !recover
  )
    return;

  const candidates = priorAuthoredCandidates(observer, history);
  const select = (value: unknown) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).length !== 1 ||
      !('userMessage' in value) ||
      typeof value.userMessage !== 'string'
    )
      return;
    const exact = value.userMessage;
    const admitted = input.currentHistory
      ? priorAuthoredCandidates(observer, input.currentHistory())
      : candidates;
    const matches = admitted.filter(source => source.question === exact);
    return matches.length === 1 ? matches[0] : undefined;
  };
  let grant:
    | {
        selected: (typeof candidates)[number];
        operation: Operation;
        signal: AbortSignal;
        guard: ReturnType<typeof observeAnswerMemoryProviderOwner>;
        saveSession?: ApprovedSaveSession<string>;
      }
    | undefined;
  let receipt: 'not_attempted' | 'not_saved' | 'saved' = 'not_attempted';
  const dispose = () => {
    grant?.saveSession?.finish();
    grant?.guard.setHolding(false);
    grant?.guard.dispose();
    grant = undefined;
  };
  const matchesOffer = (
    value: unknown,
    signal: AbortSignal,
    operation: Operation,
  ) =>
    grant &&
    signal === grant.signal &&
    operation.operationRunId === grant.operation.operationRunId &&
    operation.operationKey === grant.operation.operationKey &&
    select(value)?.id === grant.selected.id
      ? grant
      : undefined;

  const makeSaveInput = (
    approved: NonNullable<typeof grant>,
    fence: () => boolean,
  ): ConversationHistorySave => ({
    requestId,
    sessionId: session.id,
    sessionVersion: session.version,
    question,
    operation: approved.operation,
    localOnly: true,
    approvedSource: {
      requestId: approved.selected.id,
      text: approved.selected.question,
      protectedPrior: {
        createdAt: approved.selected.createdAt,
        current: fence,
      },
    },
  });

  const action: LocalActionTool = {
    id,
    version,
    completion: 'host_terminal',
    description: declared.description,
    inputSchema: declared.inputSchema,
    parseInput(value) {
      const matching = select(value);
      return matching ? { userMessage: matching.question } : undefined;
    },
    async authorize(value, signal, operation) {
      if (
        !operation ||
        operation.operationRunId !== runId ||
        signal.aborted ||
        receipt !== 'not_attempted'
      )
        return false;
      const selected = select(value);
      if (!selected) return false;
      receipt = 'not_saved';
      const guard = observeAnswerMemoryProviderOwner(owner, signal);
      const current = () => guard.isCurrent() && model.isCurrent?.() !== false;
      try {
        if (
          !(await guard.recheck()) ||
          !current() ||
          !(await guard.ask(() => confirm(selected.question, signal))) ||
          !current() ||
          !(await guard.recheck()) ||
          !current()
        )
          return false;
        grant = { signal, guard, selected, operation };
        return true;
      } finally {
        if (!grant) guard.dispose();
      }
    },
    async execute({ input: value, signal, operationRunId, operationKey }) {
      const approved = matchesOffer(value, signal, {
        operationRunId,
        operationKey,
      });
      if (!approved || approved.saveSession || signal.aborted)
        throw new Error('The selected source has no current approval.');
      approved.guard.setHolding(true);
      const saveSession = createApprovedSaveSession<string>({
        execution: approved.guard.execution,
        lease: observer.onApprovedSave?.(),
        signal,
        sameOwner: () =>
          approved.guard.ownerOnly() && model.isCurrent?.() !== false,
        watchOwner: approved.guard.watchOwnerLost,
        recheck: (...check) => approved.guard.recheckOwner(...check),
        write: async (fence, writeSignal) => {
          const savedId = await save(
            makeSaveInput(approved, fence),
            writeSignal,
          );
          return savedId || undefined;
        },
        readback: async (fence, confirmSignal) => {
          const found = await recover(
            makeSaveInput(approved, fence),
            confirmSignal,
            true,
          );
          return found?.id && fence() ? found.id : undefined;
        },
      });
      const outcome = await saveSession.write();
      if (outcome.status !== 'committed') {
        saveSession.finish();
        approved.guard.setHolding(false);
        if (outcome.status === 'cancelled') receipt = 'not_attempted';
        throw new Error('The approved memory did not commit.');
      }
      approved.saveSession = saveSession;
      return { items: [], coverage: [], conflicts: [] };
    },
  };
  return {
    action,
    receipt: () => receipt,
    dispose,
    async confirmTerminal(
      offer: Operation & {
        readonly input: unknown;
        readonly signal: AbortSignal;
        readonly toolId: string;
        readonly toolVersion: string;
      },
    ) {
      const approved = matchesOffer(offer.input, offer.signal, offer);
      if (
        offer.toolId !== id ||
        offer.toolVersion !== version ||
        !approved?.saveSession
      )
        return;
      try {
        if (!(await approved.saveSession.confirm())) return;
        receipt = 'saved';
        return {
          committed: true,
          value: {
            answer: t('historyDisplay.savedConversationMemory'),
            answerKind: 'conversation' as const,
          },
        };
      } finally {
        dispose();
      }
    },
  };
}
