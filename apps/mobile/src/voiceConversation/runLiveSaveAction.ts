import {
  runOwnedLiveGraphTool,
  type LocalActionTool,
  type OwnedLiveGraphToolOptions,
} from '@orot/agent-runtime';
import { t } from '../i18n';
import type { GroundedRagAnswer } from '../ragConversation/task';
import type { bindLiveSaveConfirmation } from './liveSaveConfirmation';

/** Run the one write of a call save under its on-screen approval. It reports
 * success to the graph only once `saved` holds. A failure decides nothing: the
 * caller claims an outcome from its own receipt. */
export async function runLiveSaveAction(input: {
  readonly graph: OwnedLiveGraphToolOptions<GroundedRagAnswer>;
  readonly approval: ReturnType<typeof bindLiveSaveConfirmation>;
  readonly action: LocalActionTool;
  readonly saved: () => boolean;
}) {
  const { graph, approval, action, saved } = input;
  const { workflow } = graph;
  try {
    await runOwnedLiveGraphTool({
      ...graph,
      current: approval.current,
      workflow: {
        ...workflow,
        actions: [action],
        confirmTerminalLocalAction: async () =>
          saved()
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
    // The caller's receipt, not the failure, decides what may be claimed.
  } finally {
    approval.dispose();
  }
}
