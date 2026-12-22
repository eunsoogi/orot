import {
  runOwnedLiveGraphTool,
  type LocalActionTool,
} from '@orot/agent-runtime';
import { appOrdinaryConversationMemory } from '../aiFeatures/integration/appOrdinaryConversationMemory';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { conversationToolIds as ids } from '../conversationTools/conversationToolDeclarations';
import {
  proposedStatement,
  statementSaveDeclaration,
} from '../conversationTools/statementSaveDeclarations';
import { t } from '../i18n';
import { spokenStatement } from '../manualHistory/spokenStatement';
import { declinesStatementRetention } from '../memory/userStatementMemory';
import { createStandingAuthoredMemoryAdmission } from '../ragConversation/standingAuthoredMemoryAdmission';
import { UnwrittenSaveError } from '../storage/unwrittenSave';
import type { StandingAuthoredMemoryApproval } from '../storage/standingAuthoredMemoryApproval';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { bindLiveSaveConfirmation } from './liveSaveConfirmation';
import type {
  LiveStoredSave,
  LiveStoredSaveResult,
  runLiveStoredSave,
} from './runLiveStoredSave';

/** One admitted save of the user's own words, with every line the app
 * transcribed for this user on this call, oldest first. */
export type LiveSpokenSave = LiveStoredSave &
  Readonly<{ lines: readonly string[] }>;

type Input = Omit<Parameters<typeof runLiveStoredSave>[0], 'save'> & {
  readonly save: LiveSpokenSave;
};

/** The user's own words behind a proposal, from the newest line that has them. */
function spokenSource(lines: readonly string[], proposed: string) {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]!;
    const statement = spokenStatement(line, proposed);
    if (statement)
      return { line, statement, newest: index === lines.length - 1 };
  }
}

/** Save words the user said on this call. The model only points at them: the
 * saved text is copied from the app's transcript, the user approves that exact
 * text on screen, and a late or repeated call never writes it twice. */
export async function runLiveSpokenSave(
  input: Input,
): Promise<LiveStoredSaveResult> {
  const { graph, conversation, confirm } = input;
  const { uncertain } = input.saves;
  const { call, data, lines } = input.save;
  const { workflow, signal, utterance } = graph;
  const settled = (outcome: LiveSaveOutcome) =>
    ({ status: 'stored_save', call, outcome }) as const;
  const declared = statementSaveDeclaration(call.name);
  const write = data.saveSpokenStatement;
  if (
    !declared ||
    !write ||
    !conversation ||
    !confirm ||
    utterance.kind !== 'app-finalized' ||
    declinesStatementRetention(utterance.request)
  )
    return settled('not_saved');
  const parse = (value: unknown) => proposedStatement(declared.name, value);
  const proposed = parse(JSON.parse(call.args));
  if (!proposed?.trim()) return settled('nothing_to_save');
  const source = spokenSource(lines, proposed);
  if (!source) return settled('not_saved');
  const { line, statement } = source;
  // One statement is one entry of a call, whichever save proposes it.
  const requestId =
    'live-statement:' + fingerprint([call.callId, call.sessionId, statement]);
  if (uncertain.has(requestId)) return settled('unknown');

  const { store, sessionId } = conversation;
  const approval = bindLiveSaveConfirmation({
    signal,
    current: () =>
      graph.current() &&
      utterance.current() &&
      store.treatment.isActive(sessionId) === true,
    confirm,
    protectedDataAvailable: input.protectedDataAvailable,
    lease: () => store.treatment.lease(sessionId),
  });
  const automatic = declared.name === ids.ordinaryMemory;
  let standing: StandingAuthoredMemoryApproval | undefined;
  // Settings > saving without asking covers words the user just said, exactly
  // as it does for a typed message, and never an earlier statement.
  const admitStanding = createStandingAuthoredMemoryAdmission({
    question: line,
    eligible: approval.current,
    current: approval.current,
    lookup: scope => appOrdinaryConversationMemory.capture(scope),
    claim() {},
  });
  const authorize = async (operation: AbortSignal) => {
    if (
      source.newest &&
      (automatic || declared.name === ids.currentStatement) &&
      (await approval.admitStanding(async () => {
        standing = await admitStanding(statement, operation);
        return standing?.current() === true;
      }))
    )
      return true;
    standing = undefined;
    // A nomination nobody asked for never interrupts the call with a question.
    return !automatic && approval.confirmHistorySave(statement, operation);
  };
  let dispatched = false;
  let saved = false;
  const action: LocalActionTool = {
    id: declared.name,
    version: '1',
    completion: 'host_terminal',
    description: declared.description,
    inputSchema: declared.inputSchema,
    parseInput: value =>
      parse(value) === proposed ? { [declared.field]: proposed } : undefined,
    authorize: (_, operation) => authorize(operation),
    async execute({ signal: operation }) {
      // A new conversation has no stored session until something is saved in it.
      const lease = await store.treatment.begin(sessionId, operation);
      dispatched = true;
      const id = await write(
        {
          requestId,
          sessionId: lease.id,
          sessionVersion: lease.version,
          line,
          statement,
          localOnly: declared.name !== ids.statedMemory,
          standingApproval: standing,
          current: () => {
            const now = store.treatment.lease(sessionId);
            return (
              approval.current() &&
              now?.id === lease.id &&
              now.version === lease.version
            );
          },
        },
        operation,
      ).catch(error => {
        if (error instanceof UnwrittenSaveError) dispatched = false;
        throw error;
      });
      saved = Boolean(id);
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
  if (saved) return settled('saved');
  if (!dispatched) return settled('not_saved');
  uncertain.add(requestId);
  return settled('unknown');
}
