import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../../conversationTools/generatedSaveDeclarations';
import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  approvedSaveError,
  createApprovedSaveSession,
  type ApprovedSaveSession,
} from '../../ragConversation/carryOutApprovedSave';
import type { GroundedRagAnswer } from '../../ragConversation/task';
import type {
  AnswerMemoryBookmarkDisposition,
  AnswerMemoryTerminalOperation,
} from '../../storage/conversationAnswerMemoryTerminalReceipt';
import { UnwrittenSaveError } from '../../storage/unwrittenSave';
import { savedBookmarkId } from '../../memory/savedBookmarkIds';
import { t } from '../../i18n';
import { answerMemoryAvailable } from './conversationSaveAvailability';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { AiFeatureLocalData } from './localData';
import {
  answerMemorySelection,
  answerSaveSessionHooks,
  answerWhenAsked,
  conversationAnswerMemoryAdmission,
  finishAnswerSaveGuard,
  type PreparedAnswerSave,
} from './conversationAnswerMemoryAdmission';
const toolVersion = '1';
const unavailable = 'The original answer is unavailable.';
type Confirm = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;
const declared = generatedSaveDeclaration(conversationToolIds.answer)!;
const exactTarget = (value: unknown) =>
  acceptsGeneratedSaveTarget(conversationToolIds.answer, value);

export function conversationAnswerMemoryAction(input: {
  data: AiFeatureLocalData;
  observer?: RagConversationObserver;
  admittedAnswerIds: ReadonlySet<string>;
  terminalRunId?: string;
  providerOwner?: NonNullable<RagConversationObserver['templateProposalOwner']>;
}) {
  const { data, observer, terminalRunId } = input;
  const owner = observer?.retentionSession;
  const currentRequestId = observer?.retentionRequestId;
  const { archived, target, providerOwner } = answerMemorySelection(input);
  let receipt: 'not_attempted' | 'not_saved' | AnswerMemoryBookmarkDisposition =
    'not_attempted';
  let prepared: PreparedAnswerSave | undefined;
  let pendingConfirmation:
    | (PreparedAnswerSave & {
        session: ApprovedSaveSession<AnswerMemoryBookmarkDisposition>;
      })
    | undefined;
  const confirmTerminal: Confirm = async offered => {
    const pending = pendingConfirmation;
    if (
      !pending?.operation ||
      pending.signal !== offered.signal ||
      !exactTarget(offered.input) ||
      offered.operationRunId !== pending.operation.operationRunId ||
      offered.operationKey !== pending.operation.operationKey ||
      offered.toolId !== conversationToolIds.answer ||
      offered.toolVersion !== toolVersion
    )
      return;
    pendingConfirmation = undefined;
    try {
      const disposition = await pending.session.confirm();
      if (!disposition) return;
      receipt = disposition;
      const key =
        disposition === 'saved'
          ? 'historyDisplay.savedConversationMemory'
          : 'historyDisplay.conversationMemoryAlreadySaved';
      return {
        committed: disposition === 'saved',
        value: { answer: t(key), answerKind: 'conversation' },
      };
    } finally {
      finishAnswerSaveGuard(pending.guard, pending.session);
    }
  };
  if (!answerMemoryAvailable(input) || !owner || !currentRequestId || !target)
    return {
      actions: [] as LocalActionTool[],
      receipt: () => 'not_attempted' as const,
      kept: undefined,
    };
  const asked = archived ? undefined : answerWhenAsked(data, target.id);
  const authorize = async (
    value: unknown,
    signal: AbortSignal,
    terminal?: { operationRunId: string; operationKey: string },
  ) => {
    prepared?.guard.dispose();
    prepared = undefined;
    if (
      !exactTarget(value) ||
      !answerMemorySelection(input).eligible ||
      signal.aborted ||
      pendingConfirmation ||
      receipt === 'saved' ||
      receipt === 'already_saved' ||
      (terminalRunId && terminal?.operationRunId !== terminalRunId)
    )
      return false;
    receipt = 'not_saved';
    const guard = conversationAnswerMemoryAdmission(
      providerOwner,
      archived ?? undefined,
      signal,
    );
    let keep = false;
    try {
      let activeFence = () =>
        guard.isCurrent() &&
        observer?.liveSaveCurrent?.() !== false &&
        observer?.expectedConversationModel?.isCurrent?.() !== false;
      const current = () => activeFence();
      const storage =
        (await guard.recheck()) &&
        (await data.openConversationArtifactStorage?.());
      if (!storage || !current()) return false;
      const operation: AnswerMemoryTerminalOperation | undefined =
        terminalRunId && terminal
          ? { ...terminal, toolId: conversationToolIds.answer, toolVersion }
          : undefined;
      const source = await storage.prepareAnswerMemory(
        {
          id: target.id,
          owner,
          currentRequestId,
          requestless: observer?.liveSaveCurrent !== undefined,
          current,
        },
        operation,
      );
      if (
        !source ||
        !current() ||
        (archived
          ? !archived.matches(source.preview)
          : source.preview !== (await asked)) ||
        !(await guard.recheck())
      )
        return false;
      prepared = {
        signal,
        setFence: f => {
          activeFence = f;
        },
        save: source.commit,
        saveTerminal: source.commitTerminal,
        confirm: source.confirmTerminalCommit,
        operation,
        guard,
      };
      return (keep = true);
    } finally {
      if (!keep) guard.dispose();
    }
  };
  const actions: LocalActionTool[] = [
    {
      id: conversationToolIds.answer,
      version: toolVersion,
      ...(terminalRunId ? { completion: 'host_terminal' as const } : {}),
      description: declared.description,
      inputSchema: declared.parameters,
      parseInput: v =>
        exactTarget(v) ? { target: 'previous_completed_answer' } : undefined,
      authorize,
      async execute({ input: value, signal, operationRunId, operationKey }) {
        const approved = prepared;
        prepared = undefined;
        if (
          !approved ||
          approved.signal !== signal ||
          signal.aborted ||
          !exactTarget(value) ||
          (terminalRunId &&
            (approved.operation?.operationRunId !== operationRunId ||
              approved.operation?.operationKey !== operationKey))
        ) {
          approved?.guard.dispose();
          throw new UnwrittenSaveError(
            'The original answer has not been confirmed.',
          );
        }
        approved.guard.setHolding(true);
        const op = approved.operation;
        const session =
          createApprovedSaveSession<AnswerMemoryBookmarkDisposition>({
            ...answerSaveSessionHooks(approved.guard, observer),
            signal,
            write: async fence => {
              approved.setFence(fence);
              return op
                ? approved.saveTerminal(op)
                : (await approved.save())
                  ? 'saved'
                  : undefined;
            },
            readback: async fence => {
              approved.setFence(fence);
              return op ? approved.confirm(op) : undefined;
            },
          });
        try {
          const outcome = await session.write();
          if (outcome.status !== 'committed') {
            if (outcome.status === 'cancelled') receipt = 'not_attempted';
            throw approvedSaveError(outcome, unavailable);
          }
          if (op) pendingConfirmation = { ...approved, session };
          else receipt = 'saved';
        } finally {
          if (!pendingConfirmation)
            finishAnswerSaveGuard(approved.guard, session);
        }
        return { items: [], coverage: [], conflicts: [] };
      },
    },
  ];
  return {
    actions,
    receipt: () => receipt,
    kept: savedBookmarkId('answer', target.id),
    confirmTerminal: terminalRunId ? confirmTerminal : undefined,
    dispose() {
      if (prepared) finishAnswerSaveGuard(prepared.guard);
      if (pendingConfirmation)
        finishAnswerSaveGuard(
          pendingConfirmation.guard,
          pendingConfirmation.session,
        );
      prepared = pendingConfirmation = undefined;
    },
  };
}
