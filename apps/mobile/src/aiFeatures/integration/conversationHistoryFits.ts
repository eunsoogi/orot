import type { EligiblePromptTurn } from '../../storage/conversationPromptTurns';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import {
  fitsRemoteConversationHistory,
  remoteConversationHistoryBudget,
} from './remoteConversationBudget';

/** The selected route's existing history budget, for a request whose history
 * is read directly instead of through the context workflow. */
export function conversationHistoryFits(selected: {
  readonly option: ProviderSelectionOption;
}) {
  const limit = remoteConversationHistoryBudget(selected.option);
  return (
    turns: readonly Pick<
      EligiblePromptTurn,
      'id' | 'createdAt' | 'question' | 'answer'
    >[],
  ) =>
    fitsRemoteConversationHistory(
      { turns: turns.map(turn => ({ ...turn, digest: '' })) },
      limit,
    );
}
