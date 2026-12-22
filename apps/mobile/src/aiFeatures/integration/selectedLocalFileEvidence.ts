import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

export type SelectedLocalFile = NonNullable<
  RagConversationObserver['selectedLocalFile']
>;

/** Reserve this immutable source in the common workflow's initial evidence. It
 * comes from this explicit attachment alone, never from other records. */
export async function selectedLocalFileEvidence(
  registry: LocalEvidenceReferenceRegistry,
  selection: SelectedLocalFile,
  protectedCurrent: () => Promise<boolean>,
  signal: AbortSignal,
) {
  const valid = async (demand: AbortSignal) =>
    !demand.aborted && (await protectedCurrent()) && !demand.aborted;
  if (!(await valid(signal)))
    throw new Error('The selected file is no longer current.');
  // The adapter places an original in the request itself. The evidence only
  // names it, so the model has an ID to cite; the extracted text stays here.
  const content = selection.original
    ? 'The attached file is included in this request as its original document. Read it there, and cite this evidence ID for anything taken from it.'
    : selection.sections
        .map(section =>
          section.pageNumber === undefined
            ? section.text
            : `[Page ${section.pageNumber}]\n${section.text}`,
        )
        .join('\n\n');
  return registry.add({
    reference: {
      sourceKind: 'personal_record',
      sourceId: selection.sourceId,
      sourceRevision: selection.contentHash,
      evidenceId: selection.sourceId,
      evidenceRevision: selection.contentHash,
      locator: { kind: 'attached-local-document' },
      effectiveTime: null,
      reviewState: 'unreviewed',
    },
    content,
    validate: valid,
    // No durable file path or medical-record identity was issued to this attachment.
    readSource: async () => ({ status: 'changed' }),
  });
}
