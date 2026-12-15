import type { DiseaseHypothesisRunOutcome } from './types';
import type {
  PhotoObservation,
  PhotoPresentation,
} from '../healthEvidence/conversationImageObservations';

type Source = Readonly<{
  replyId: string;
  position: number;
  submittedAt: string;
  revision: 'sent-jpeg-v1';
  label: string;
}>;
export type PossibilityPhotoSources = Readonly<{
  version: 1;
  photos: readonly Source[];
}>;

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function source(value: unknown): value is Source {
  if (!object(value) || Object.keys(value).length !== 5) return false;
  const { replyId, position, submittedAt, revision, label } = value;
  if (
    typeof replyId !== 'string' ||
    !/^photo-reply:[0-9a-f]{32}$/u.test(replyId) ||
    (position !== 1 && position !== 2 && position !== 3) ||
    typeof submittedAt !== 'string' ||
    revision !== 'sent-jpeg-v1' ||
    typeof label !== 'string' ||
    !/^대화 사진 (?:· )?첨부일 [0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(label)
  )
    return false;
  const milliseconds = Date.parse(submittedAt);
  return (
    Number.isFinite(milliseconds) &&
    new Date(milliseconds).toISOString() === submittedAt
  );
}

/** Strict local format, not a statement that the source still exists. */
export function readPossibilityPhotoSources(
  value: unknown,
): PossibilityPhotoSources | undefined {
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    value.version !== 1 ||
    !Array.isArray(value.photos) ||
    value.photos.length < 1 ||
    value.photos.length > 4 ||
    !value.photos.every(source)
  )
    return;
  const photos: Source[] = value.photos;
  if (
    new Set(photos.map(photo => photo.replyId + '#' + photo.position)).size !==
    photos.length
  )
    return;
  return { version: 1, photos };
}

/** Called with app-admitted observations, never fields produced by the possibility model. */
export function capturePossibilityPhotoSources(
  observations: readonly PhotoObservation[],
  presentation: PhotoPresentation,
) {
  return readPossibilityPhotoSources({
    version: 1,
    photos: presentation.sources.flatMap(photo => {
      const observation = observations.find(item => item.id === photo.id);
      return observation
        ? [
            {
              replyId: photo.replyId,
              position: photo.position,
              submittedAt: photo.submittedAt,
              revision: 'sent-jpeg-v1',
              label: photo.label,
            },
          ]
        : [];
    }),
  });
}

/** The standalone producer calls this only while its photograph review still owns publication. */
export function attachPossibilityPhotoSources(
  value: DiseaseHypothesisRunOutcome,
  sources: PossibilityPhotoSources,
): DiseaseHypothesisRunOutcome {
  if (value.status !== 'workflow' || value.result.status !== 'result')
    return value;
  return {
    ...value,
    result: {
      ...value.result,
      value: { ...value.result.value, possibilityPhotoSources: sources },
    },
  };
}
