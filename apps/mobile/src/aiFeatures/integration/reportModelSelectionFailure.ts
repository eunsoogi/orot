import type { ProviderErrorCode } from '@orot/model-runtime';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { providerFailureKind } from '../../ragConversation/outcome';

export function reportModelSelectionFailure(
  code: ProviderErrorCode | undefined,
) {
  const kind = providerFailureKind(code);
  return kind ? getRagConversationFailureCopy(kind) : undefined;
}
