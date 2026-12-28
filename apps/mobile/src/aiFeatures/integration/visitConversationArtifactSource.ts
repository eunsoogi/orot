import type { EvidenceReference } from '@orot/agent-runtime';
import { parseConversationLocator } from '../../agent/visitQuestions/conversationEvidence';
import type { VisitConversationArtifactSource } from '../../conversationTools/conversationArtifactSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { RetainedSourceInvalidError } from './retainedSourceError';

const PHOTO_SOURCE_ID = /^(photo-reply:[0-9a-f]{32})#([1-3])$/u;

/** Parse a Visit photo citation identity (`<replyId>#<position>`) into its reply ID and 1-based slot. */
export function parseVisitPhotoCitationId(
  id: string,
): { readonly replyId: string; readonly position: 1 | 2 | 3 } | undefined {
  const match = PHOTO_SOURCE_ID.exec(id);
  if (!match) return undefined;
  return {
    replyId: match[1]!,
    position: Number(match[2]) as 1 | 2 | 3,
  };
}

/** Whether a resolved reference is a Visit Questions meal or sent-photo observation citation. */
export function isVisitConversationEvidenceReference(
  ref: EvidenceReference,
  registry: LocalEvidenceReferenceRegistry,
): boolean {
  const original = registry.resolve(ref);
  return Boolean(
    original?.sourceKind === 'personal_record' &&
    parseConversationLocator(original.locator),
  );
}

/**
 * Capture a Visit Questions meal or sent-photo observation citation for
 * Conversation artifact retention. Only Visit Questions retention uses this
 * path; `captureEvidenceSources` keeps refusing `conversation_evidence` for
 * all non-Visit callers.
 */
export async function captureVisitConversationEvidenceSource(
  ref: EvidenceReference,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
): Promise<{
  readonly original: EvidenceReference;
  readonly source: VisitConversationArtifactSource;
}> {
  if (signal.aborted) throw new Error('Saving was cancelled.');
  const original = registry.resolve(ref);
  const parsed = original && parseConversationLocator(original.locator);
  if (!original || !parsed || original.sourceKind !== 'personal_record')
    throw new RetainedSourceInvalidError(
      'The cited source changed before saving.',
    );
  const read = await registry.readSource(ref, signal);
  if (signal.aborted) throw new Error('Saving was cancelled.');
  if (read.status === 'missing' || read.status === 'changed')
    throw new RetainedSourceInvalidError(
      'The cited source changed before saving.',
    );
  if (read.status !== 'available')
    throw new Error('The cited source changed before saving.');
  if (
    read.document.sourceKind !== 'conversation_evidence' ||
    read.document.source.kind !== parsed.kind ||
    read.document.source.id !== parsed.id ||
    read.document.source.revision !== parsed.revision ||
    read.document.source.occurredAt !== parsed.occurredAt ||
    read.retainedSourceCurrent?.() === false ||
    !(await registry.revalidateEvidence([ref], signal))
  )
    throw new RetainedSourceInvalidError(
      'The cited source changed before saving.',
    );
  if (parsed.kind === 'meal_record') {
    if (
      original.sourceId !== `meal_record:${parsed.id}` ||
      original.evidenceId !== original.sourceId ||
      original.sourceRevision !== parsed.revision
    )
      throw new RetainedSourceInvalidError(
        'The cited meal identity is invalid.',
      );
    return {
      original,
      source: {
        kind: 'visit_meal_record',
        reference: original,
        id: parsed.id,
        revision: parsed.revision,
        occurredAt: parsed.occurredAt,
      },
    };
  }
  const slot = parseVisitPhotoCitationId(parsed.id);
  if (
    !slot ||
    parsed.revision !== 'sent-jpeg-v1' ||
    original.sourceId !== `conversation_photo:${parsed.id}` ||
    original.evidenceId !== original.sourceId ||
    original.sourceRevision !== 'sent-jpeg-v1'
  )
    throw new RetainedSourceInvalidError(
      'The cited photo identity is invalid.',
    );
  return {
    original,
    source: {
      kind: 'visit_conversation_photo',
      reference: original,
      replyId: slot.replyId,
      position: slot.position,
      occurredAt: parsed.occurredAt,
      revision: 'sent-jpeg-v1',
    },
  };
}
