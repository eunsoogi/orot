import type { BoundVisitQuestionsBookmark } from '../../ragConversation/semanticVisitQuestionsBookmark';
import { readBetweenWrites } from '../../storage/readBetweenWrites';
import type {
  CapturedVisitQuestionsLinkAdmission,
  VisitQuestionsLinkWriteReceipt,
} from '../../storage/visitQuestionsLinkBookmark';

/** Proves the committed link from its stored row. A save that waits for the
 * person also waits for a write that overlaps this read. */
export async function confirmStoredVisitLink(input: {
  readonly receipt: VisitQuestionsLinkWriteReceipt | undefined;
  readonly bookmark: BoundVisitQuestionsBookmark;
  readonly admission: CapturedVisitQuestionsLinkAdmission;
  readonly fence: () => boolean;
  readonly signal: AbortSignal;
  readonly waits: boolean;
}) {
  const { receipt, bookmark, fence } = input;
  if (!receipt) return undefined;
  const read = () => {
    const protection = bookmark.protection();
    return receipt.confirmTerminalReadback({
      current: () => fence() && protection.intact(),
      confirmProtected: protection.confirm,
      accept: () => receipt,
    });
  };
  return input.waits
    ? readBetweenWrites(input.admission.database, input.signal, read)
    : read();
}
