import { readConversationEvidenceSource } from '../../agent/visitQuestions/conversationSources';
import { readPossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { stableJson } from './evidenceUtils';

type Photo = NonNullable<
  ReturnType<typeof readPossibilityPhotoSources>
>['photos'][number];

/** Source detail only. The caller pins the exact current report before and
 * after reading and never exposes this reader to the model registry. */
export async function readOwnedPossibilityPhoto(
  photo: Photo,
  signal: AbortSignal,
  owner: {
    current(): boolean;
    readAttestation(signal: AbortSignal): Promise<unknown>;
  },
): Promise<EvidenceSourceReadResult> {
  const admits = async (active: AbortSignal) =>
    !active.aborted &&
    owner.current() &&
    readPossibilityPhotoSources(
      await owner.readAttestation(active),
    )?.photos.some(candidate => stableJson(candidate) === stableJson(photo)) ===
      true &&
    !active.aborted &&
    owner.current();
  if (!(await admits(signal))) return { status: 'missing' };
  const result = await readConversationEvidenceSource(
    {
      kind: 'conversation_photo',
      id: photo.replyId + '#' + photo.position,
      revision: photo.revision,
      occurredAt: photo.submittedAt,
      label: photo.label,
      observation: '',
    },
    signal,
  );
  if (!(await admits(signal))) return { status: 'missing' };
  if (
    result.status !== 'available' ||
    result.document.sourceKind !== 'conversation_evidence'
  )
    return result;
  const original = result.document.photo;
  if (!original) return result;
  const current = () => owner.current() && original.current();
  return {
    ...result,
    retainedSourceCurrent: current,
    document: {
      ...result.document,
      photo: {
        ...original,
        current,
        async read(active) {
          if (!(await admits(active)) || !current()) return;
          const image = await original.read(active);
          return image && current() && (await admits(active))
            ? image
            : undefined;
        },
      },
    },
  };
}
