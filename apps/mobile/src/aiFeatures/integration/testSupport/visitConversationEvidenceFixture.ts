import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import type { VisitQuestionEvidenceMetadata } from '../../../agent/visitQuestions/evidence';
import {
  decoded,
  type openPhotoAnalysis,
  period,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import {
  runVisitWithConversationEvidence,
  type VisitConversationEvidence,
} from '../visitConversationEvidenceRun';

/** Shared synthetic helpers for the Conversation photo and meal paths of
 * Visit Questions. Only synthetic JPEGs and meal rows in memory are used. */
export type PhotoFixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
export const visitNow = () => period.toExclusive;

export const visitSearchRequest = (
  signal: AbortSignal,
  limit = 6,
): EvidenceSearchRequest => ({
  operationRunId: 'synthetic-run',
  operationKey: 'synthetic-key',
  input: { fromDate: '2026-12-01', toDate: '2026-12-07' },
  allowedScope: { sourceKinds: ['personal_record'] },
  resultLimit: limit,
  maxPayloadBytes: 64 * 1024,
  signal,
});

/** Decoded image bytes of every adapter request, one array per request. */
export const sentImages = (f: PhotoFixture) =>
  f.photo.startPhotoResponse.mock.calls.map(([, , { directPhoto }]) =>
    'jpegBase64s' in directPhoto
      ? directPhoto.jpegBase64s.map(decoded)
      : 'jpegBase64' in directPhoto
        ? [decoded(directPhoto.jpegBase64)]
        : [],
  );

/** A recorded meal whose menu photo is never part of the meal text.
 * `digit` is one hex digit that makes the meal photo hash unique. */
export async function addMeal(
  f: PhotoFixture,
  id = 'lunch-1',
  digit = 'a',
  capturedAt?: string,
) {
  const photos = [
    photo(id, 0, hash(digit), { ...(capturedAt ? { capturedAt } : {}) }),
  ];
  await insertMeal(
    f.archive,
    { ...mealWith(id, photos), menuItems: [food()] },
    photos,
  );
}

/** Run new visit questions with a synthetic workflow that calls the period tool once. */
export async function runVisit(f: PhotoFixture, limit?: number) {
  const metadata = new Map<string, VisitQuestionEvidenceMetadata>();
  let seen: VisitConversationEvidence | undefined;
  const items = await runVisitWithConversationEvidence({
    selected: f.selected,
    artifacts: false,
    metadata,
    signal: f.photo.controller.signal,
    now: visitNow,
    run: async conversation => {
      seen = conversation;
      const batch = await conversation.tool?.search(
        visitSearchRequest(f.photo.controller.signal, limit),
      );
      return batch && 'items' in batch ? batch.items : [];
    },
  });
  return { items, metadata, conversation: seen! };
}
