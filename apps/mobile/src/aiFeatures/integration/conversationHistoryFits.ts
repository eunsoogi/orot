import type { EligiblePromptTurn } from '../../storage/conversationPromptTurns';
import { onDeviceSummaryWindow } from './conversationContextRoute';
import {
  fitsRemoteConversationHistory,
  onDeviceConversationHistory,
  remoteConversationHistoryBudget,
} from './remoteConversationBudget';

/** The selected route's existing history budget, for a request whose history
 * is read directly instead of through the context workflow. */
export function conversationHistoryFits(
  selected: Parameters<typeof onDeviceSummaryWindow>[0],
) {
  const window = onDeviceSummaryWindow(selected);
  const limit =
    window === undefined
      ? remoteConversationHistoryBudget(selected.option)
      : onDeviceConversationHistory(window).budget;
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
