import {
  runOwnedLiveGraphTool,
  type LocalActionTool,
  type OwnedLiveGraphToolOptions,
} from '@orot/agent-runtime';
import { t } from '../i18n';
import type { GroundedRagAnswer } from '../ragConversation/task';
import type { admitLiveSave } from './liveSaveAdmission';

/** Run the one write of a call save inside its boundary. It reports
 * success to the graph only once `saved` holds. A failure decides nothing: the
 * caller claims an outcome from its own receipt. */
export async function runLiveSaveAction(input: {
  readonly graph: OwnedLiveGraphToolOptions<GroundedRagAnswer>;
  readonly admission: ReturnType<typeof admitLiveSave>;
  readonly action: LocalActionTool;
  readonly saved: () => boolean;
}) {
  const { graph, admission, action, saved } = input;
  const { workflow } = graph;
  try {
    await runOwnedLiveGraphTool({
      ...graph,
      current: admission.current,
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
        beforeLocalAction: admission.guard(workflow.beforeLocalAction),
      },
    });
  } catch {
    // The caller's receipt, not the failure, decides what may be claimed.
  }
}
