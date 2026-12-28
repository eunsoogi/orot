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
  const check = async (
    active: AbortSignal,
  ): Promise<'admitted' | 'missing' | 'unavailable'> => {
    if (active.aborted || !owner.current()) return 'unavailable';
    let attestation: unknown;
    try {
      attestation = await owner.readAttestation(active);
    } catch {
      // A storage or epoch failure says nothing about whether the photo still exists.
      return 'unavailable';
    }
    if (active.aborted || !owner.current()) return 'unavailable';
    return readPossibilityPhotoSources(attestation)?.photos.some(
      candidate => stableJson(candidate) === stableJson(photo),
    ) === true
      ? 'admitted'
      : 'missing';
  };
  const before = await check(signal);
  if (before !== 'admitted') return { status: before };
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
  if (result.status === 'unavailable') return result;
  const after = await check(signal);
  if (after !== 'admitted') return { status: after };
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
          if ((await check(active)) !== 'admitted' || !current()) return;
          const image = await original.read(active);
          return image && current() && (await check(active)) === 'admitted'
            ? image
            : undefined;
        },
      },
    },
  };
}
