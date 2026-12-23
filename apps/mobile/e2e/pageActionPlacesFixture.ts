import type { EncounterPending } from '@orot/agent-runtime';
import type { DietRepository } from '../src/diet/dietRepository';
import { createDietSession } from '../src/diet/dietSession';
import type { EncounterReviewService } from '../src/encounterReview/controller';
import type { RecordingSelection } from '../src/recording/RecordingSelectionContext';

const sourceId = 'synthetic-page-actions-recording';
const at = '2026-01-02T03:00:00.000Z';

/** A recording that exists only in this screen: nothing is stored or deleted. */
export const syntheticRecording: RecordingSelection = {
  summary: {
    source: {
      id: sourceId,
      sourceKind: 'audio_recording',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      title: '합성 녹음',
    },
    durationMs: 3000,
    transcriptReviewState: 'reviewed',
  },
  autoPlay: false,
};

const pending: EncounterPending = {
  sourceId,
  threadId: 'synthetic-page-actions-review',
  segments: [
    {
      id: 'synthetic-segment',
      transcriptId: 'synthetic-transcript',
      revision: 1,
      effectiveAt: at,
      audioRange: { startMs: 0, endMs: 3000 },
    },
  ],
  candidates: [
    {
      id: 'synthetic-candidate',
      kind: 'medication',
      text: '합성 약물 언급',
      speaker: 'unknown',
      evidence: [
        {
          segmentId: 'synthetic-segment',
          startOffset: 0,
          endOffset: 2,
          quote: '합성',
        },
      ],
    },
  ],
  conflicts: [],
};

/**
 * Scripts the review states without a model. The saved review stays loading, with no
 * review action, until the test releases it. A start delay lets the test put focus on
 * another control before the candidates arrive.
 */
export function createScriptedReview(startDelayMs: number) {
  let release = () => {};
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  const service: EncounterReviewService = {
    restore: async () => {
      await released;
      return { status: 'idle' };
    },
    start: async () => {
      if (startDelayMs > 0)
        await new Promise(resolve => setTimeout(resolve, startDelayMs));
      return { status: 'pending', pending };
    },
    decide: async (_source, approval) =>
      approval.decision === 'approve'
        ? { status: 'saved', recordIds: ['synthetic-record'] }
        : { status: 'denied' },
  };
  return { service, release };
}

const mealId = 'synthetic-page-actions-meal';
const photoId = '00000000-0000-4000-8000-000000000001';
const pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** One meal with one photo on the current day. Writes are refused, so nothing is lost. */
export function createSyntheticDiet(now = new Date()) {
  const session = createDietSession();
  const today = session.getState().date;
  const occurredAt = now.toISOString();
  const utcOffsetMinutes = -now.getTimezoneOffset();
  const stored = {
    meal: {
      id: mealId,
      occurredAt,
      utcOffsetMinutes,
      timeSource: 'camera' as const,
      detectedAt: occurredAt,
      slot: 'lunch' as const,
      slotSource: 'auto' as const,
      menuItems: [],
      partySize: null,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    },
    photos: [
      {
        id: photoId,
        mealId,
        order: 0,
        capturedAt: occurredAt,
        utcOffsetMinutes,
        timeSource: 'camera' as const,
        contentHash: `sha256:${'0'.repeat(64)}`,
        assetLocalId: null,
        width: 1,
        height: 1,
      },
    ],
    menuRecognition: null,
    deletedAt: null,
  };
  const refuse = async () => {
    throw new Error('The synthetic meal is read only.');
  };
  const repository: DietRepository = {
    loadDay: async date => ({
      meals: date === today ? [stored] : [],
      hasAnyMeal: true,
      datesWithMeals: [today],
    }),
    readMeal: async id => (id === mealId ? stored : null),
    photoFiles: async ids =>
      Object.fromEntries(
        ids.map(id => [id, { display: pixel, thumbnail: pixel }]),
      ),
    recover: async () => {},
    withoutRegistered: refuse,
    saveDrafts: refuse,
    updateMeal: refuse,
    addPhotos: refuse,
    removePhoto: refuse,
    deleteMeal: refuse,
    deleteSelectedMeals: refuse,
    undoDelete: refuse,
    commitDelete: refuse,
    discardPhotos: refuse,
  };
  return { repository, session, mealId };
}
