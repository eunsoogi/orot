import { statementSaveDeclaration } from '../../conversationTools/statementSaveDeclarations';
import { mixedAuthoredNote } from '../../memory/authoredNoteMemory';
import {
  authoredMemoryToolDescription,
  authoredMemoryToolParser,
} from './conversationAuthoredMemoryToolDescription';
import type { StandingAuthoredMemoryApproval } from '../../storage/standingAuthoredMemoryApproval';
import { observeAnswerMemoryProviderOwner } from './conversationAnswerMemoryProviderOwner';
import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../../ragConversation/task';
import type { ConversationHistorySave } from '../../storage/conversationHealthHistory';
import type { ConversationActionIdentity } from '../../storage/conversationActionReceipt';
import { t } from '../../i18n';
import { authoredMemoryAvailable } from './conversationSaveAvailability';

type ConfirmTerminal = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;
const declared = statementSaveDeclaration('remember-current-user-statement')!;
const actionId = declared.name;
import type { RagConversationObserver } from '../../ragConversation/service';
import type { AiFeatureLocalData } from './localData';

export function conversationAuthoredMemoryAction(input: {
  data: AiFeatureLocalData;
  observer?: RagConversationObserver;
  question: string;
  standing?: RagConversationObserver['authorizeStandingAuthoredMemory'];
  generalStanding?: boolean;
  /** The same setting on an explicit request, which is otherwise confirmed. */
  automatic?: RagConversationObserver['authorizeStandingAuthoredMemory'];
  terminal?: {
    owner: NonNullable<RagConversationObserver['templateProposalOwner']>;
    runId: string;
  };
}) {
  const { data, observer, question, terminal, standing, automatic } = input;
  const actionVersion = standing ? '2' : '1';
  const owner = observer?.retentionSession;
  const requestId = observer?.retentionRequestId;
  const confirm = observer?.confirmHistorySave;
  let approved:
    | {
        statement: string;
        operation?: ConversationActionIdentity;
        signal: AbortSignal;
        guard: ReturnType<typeof observeAnswerMemoryProviderOwner>;
        standingApproval?: StandingAuthoredMemoryApproval;
      }
    | undefined;
  let pending:
    | { input: ConversationHistorySave; grant: NonNullable<typeof approved> }
    | undefined;
  const dispose = () => {
    pending?.grant.guard.dispose();
    pending = undefined;
    approved?.guard.dispose();
    approved = undefined;
  };
  let receipt: 'not_attempted' | 'not_saved' | 'saved' = 'not_attempted';
  const result = {
    actions: [] as LocalActionTool[],
    receipt: () => receipt,
    dispose,
    confirmTerminal: undefined as ConfirmTerminal | undefined,
  };
  if (
    !authoredMemoryAvailable({ data, observer, standing, terminal }) ||
    !observer ||
    !terminal ||
    !requestId ||
    !owner
  )
    return result;
  // Bind the advertised note and the accepted input to the same current turn.
  const mixedNote =
    standing && input.generalStanding ? mixedAuthoredNote(question) : undefined;
  const parse = authoredMemoryToolParser(
    question,
    !!standing,
    input.generalStanding === true,
    mixedNote,
  );
  result.confirmTerminal = async offer => {
    const prepared = pending;
    if (
      !prepared ||
      prepared.grant.signal !== offer.signal ||
      prepared.grant.operation?.operationRunId !== offer.operationRunId ||
      prepared.grant.operation?.operationKey !== offer.operationKey ||
      offer.toolId !== actionId ||
      offer.toolVersion !== actionVersion ||
      parse(offer.input)?.statement !== prepared.grant.statement
    )
      return;
    pending = undefined;
    const guard = prepared.grant.guard;
    try {
      if (
        !(await guard.recheck()) ||
        !(await data.confirmAuthoredMemoryTerminal?.(
          prepared.input,
          offer.signal,
        )) ||
        !guard.isCurrent()
      )
        return;
      receipt = 'saved';
      return {
        committed: true,
        value: {
          answer: t('historyDisplay.savedConversationMemory'),
          answerKind: 'conversation',
        },
      };
    } finally {
      guard.dispose();
    }
  };
  result.actions.push({
    id: actionId,
    version: actionVersion,
    completion: 'host_terminal',
    description: authoredMemoryToolDescription(
      Boolean(standing),
      input.generalStanding === true,
      Boolean(mixedNote),
    ),
    inputSchema: declared.inputSchema,
    parseInput: parse,
    async authorize(value, signal, operation) {
      if (
        receipt !== 'not_attempted' ||
        signal.aborted ||
        operation?.operationRunId !== terminal.runId
      )
        return false;
      dispose();
      receipt = 'not_saved';
      const parsed = parse(value);
      if (!parsed) return false;
      const guard = observeAnswerMemoryProviderOwner(terminal.owner, signal);
      let keep = false;
      try {
        if (!(await guard.recheck())) return false;
        const standingApproval = await (standing ?? automatic)?.(
          parsed.statement,
          signal,
        );
        if (
          (!standingApproval?.current() &&
            (standing ||
              !confirm ||
              !(await guard.ask(() => confirm(parsed.statement, signal))))) ||
          !(await guard.recheck())
        )
          return false;
        approved = {
          ...parsed,
          signal,
          guard,
          operation,
          ...(standingApproval?.current() ? { standingApproval } : {}),
        };
        keep = true;
        return true;
      } finally {
        if (!keep) guard.dispose();
      }
    },
    async execute({ input: value, signal, operationRunId, operationKey }) {
      const grant = approved;
      approved = undefined;
      try {
        if (
          !grant ||
          grant.signal !== signal ||
          grant.operation?.operationRunId !== operationRunId ||
          grant.operation.operationKey !== operationKey ||
          !(await grant.guard.recheck()) ||
          parse(value)?.statement !== grant.statement
        )
          throw new Error('A fresh authored memory approval is required.');
        const save: ConversationHistorySave = {
          requestId,
          sessionId: owner.id,
          sessionVersion: owner.version,
          question,
          localOnly: true,
          approvedCurrentSentence: {
            statement: grant.statement,
            current: grant.guard.isCurrent,
          },
          authoredTerminal: grant.operation,
          ...(grant.standingApproval
            ? { standingApproval: grant.standingApproval }
            : {}),
        };
        const id = await data.saveConversationHistory?.(save, signal);
        if (!id) throw new Error('The approved memory could not be saved.');
        pending = { input: save, grant };
        return { items: [], coverage: [], conflicts: [] };
      } finally {
        if (!pending) grant?.guard.dispose();
      }
    },
  });
  return result;
}
