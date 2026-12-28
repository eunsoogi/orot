import { warmConversationProviderGuard } from './warmConversationProviderGuard';
import {
  AiProviderSelectionError,
  type SelectedAiResolution,
} from './provider';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { conversationBackgroundProvider } from './conversationBackgroundProvider';
import { admitModelRequest } from './admitModelRequest';
import { conversationReceiptProvider } from './conversationReceiptProvider';
import { observeConversationProviderExecution } from './observeConversationProviderExecution';
import { observedSelection } from './analysisInputOwner';

type ReceiptObserver = Pick<
  RagConversationObserver,
  | 'onProviderReceipt'
  | 'expectedConversationModel'
  | 'onExecutionState'
  | 'onProviderExecution'
  | 'beforeModelRequest'
>;

/** Both direct calls and workflow selection must use the same request-local observer.
 * Selection never emits a receipt, requests OS work or grants consent.
 * Receipt and execution observations start only at their existing provider boundaries. */
export function conversationReceiptSelection<T extends SelectedAiResolution>(
  selected: T,
  observer?: ReceiptObserver,
): T;
export function conversationReceiptSelection(
  selected: SelectedAiResolution,
  observer?: ReceiptObserver,
): SelectedAiResolution {
  const expected = observer?.expectedConversationModel;
  if (
    selected.status === 'ready' &&
    expected &&
    (selected.provider.id !== expected.providerId ||
      selected.modelId !== expected.modelId ||
      expected.isCurrent?.() === false)
  )
    throw new AiProviderSelectionError('selection-required');
  if (
    selected.status !== 'ready' ||
    (!observer?.onProviderReceipt &&
      !observer?.onExecutionState &&
      !observer?.onProviderExecution &&
      !observer?.beforeModelRequest &&
      !expected?.isCurrent &&
      !expected?.isDurablyCurrent)
  )
    return selected;
  const guarded = warmConversationProviderGuard(
    admitModelRequest(
      observeConversationProviderExecution(
        selected.provider,
        observer?.onProviderExecution,
      ),
      observer?.beforeModelRequest,
    ),
    expected?.isCurrent,
    expected?.isDurablyCurrent,
  );
  const receipt = observer?.onProviderReceipt
    ? conversationReceiptProvider(guarded, observer.onProviderReceipt)
    : guarded;
  // Keep both selection paths wrapped; workflows consume option.provider while
  // openings may call provider directly. Local inference must not request a grant.
  const provider = conversationBackgroundProvider(
    receipt,
    selected.remoteProcessing,
    observer?.onExecutionState
      ? extend => observer.onExecutionState?.(extend ? 'working' : 'local')
      : undefined,
  );
  return observedSelection(selected, provider, expected);
}
