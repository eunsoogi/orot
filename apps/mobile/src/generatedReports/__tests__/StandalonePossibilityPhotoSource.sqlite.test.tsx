import '../../../test-support/mocks/unlockedDevice';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { HealthObservation } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  bindPossibilityPhotoDisplay,
  possibilityPhotoDisplay,
} from '../../aiFeatures/integration/ownedPossibilityPhotoDisplay';
import { ConversationPhotosUsed } from '../../diseaseHypotheses/ConversationPhotosUsed';
import type { SavedSymptomSummary } from '../../diseaseHypotheses/savedSummaries';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  firstJPEG,
  openPhotoAnalysis,
  photoId,
  secondJPEG,
} from '../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { readSavedPossibilityDisplay } from '../savedPossibilityDisplay';

jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));

test('opens the same JPEG from current and cold standalone possibilities, never from legacy prose', async () => {
  const f = await openPhotoAnalysis();
  let owned = true;
  const date = '2035-01-01T00:00:00.000Z';
  const text = '대화 사진 첨부일 2035-01-01';
  const observation: HealthObservation = {
    id: 'synthetic-summary-measurement',
    effectiveAt: date,
    recordedAt: date,
    ingestedAt: date,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount: 72, unit: 'count/min' },
  };
  const revision = fingerprint(observation);
  const ref: EvidenceReference = {
    sourceKind: 'personal_record',
    sourceId: observation.id,
    evidenceId: observation.id,
    sourceRevision: revision,
    evidenceRevision: revision,
    reviewState: 'unreviewed',
    locator: null,
    effectiveTime: null,
  };
  const original: SavedSymptomSummary = {
    id: 'selected',
    createdAt: date,
    modelName: 'Synthetic',
    modelId: 'synthetic',
    providerId: 'synthetic',
    inputLineage: 'complete',
    sources: [
      {
        reference: ref,
        records: [{ kind: 'health_observation', id: observation.id, revision }],
      },
    ],
    analysis: {
      hypotheses: [
        {
          title: '합성 분석',
          summary: '합성 내용을 검토했어요.',
          supportingEvidence: [ref],
          contraryEvidence: [],
          uncertainty: '합성 한계',
          missingData: [],
        },
      ],
      conversationPhotos: [text],
      possibilityPhotoSources: {
        version: 1,
        photos: [
          {
            replyId: photoId('2'),
            position: 2,
            submittedAt: date,
            revision: 'sent-jpeg-v1',
            label: text,
          },
        ],
      },
    },
  };
  const { isCurrentLocalAgentMemoryDatabase, openLocalAgentMemoryDatabase } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  const current = () => owned && isCurrentLocalAgentMemoryDatabase(database);
  expect(isCurrentLocalAgentMemoryDatabase(f.archive)).toBe(false);
  expect(current()).toBe(true);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    confirmAvailable: async () => true,
    readAvailability: async () => true,
    subscribeToLoss: () => () => {},
  });
  try {
    await f.add('2', [firstJPEG, secondJPEG], 2, date);
    await createRecordRepository(database).put(
      'health_observation',
      observation,
    );
    const store = createSymptomSummaryStorage(database);
    await store.append(original);
    const stored = await store.read(original.id);
    if (!stored) throw new Error('Missing persisted standalone original');
    const active = bindPossibilityPhotoDisplay(
      {
        ...original.analysis,
        savedSummary: {
          status: 'saved',
          id: stored.id,
          createdAt: stored.createdAt,
          modelName: stored.modelName,
        },
      },
      stored,
      store,
      current,
    );
    // Reuse the catalog's actual guarded handle, not the fixture's raw SQL writer.
    const raw = await readSavedPossibilityDisplay(f.archive, original.id);
    if (!raw || !('analysis' in raw)) throw new Error('Missing raw stored row');
    expect(possibilityPhotoDisplay(raw.analysis)).toBeUndefined();
    const reopened = await readSavedPossibilityDisplay(
      database,
      original.id,
      current,
    );
    if (!reopened || !('analysis' in reopened))
      throw new Error('Missing cold standalone original');
    const cold = reopened.analysis;
    expect(possibilityPhotoDisplay(active)).toBeDefined();
    expect(possibilityPhotoDisplay(cold)).toBeDefined();

    const button = 'disease-conversation-photo-open-0';
    const photo = 'ai-feature-source-conversation-photo';
    for (const analysis of [active, cold]) {
      const before = f.read.mock.calls.length;
      const view = await render(
        <ConversationPhotosUsed
          lines={analysis.conversationPhotos}
          analysis={analysis}
        />,
      );
      try {
        expect(f.read).toHaveBeenCalledTimes(before);
        await fireEvent.press(await screen.findByTestId(button));
        expect((await screen.findByTestId(photo)).props.source).toEqual({
          uri: 'data:image/jpeg;base64,' + secondJPEG,
        });
        expect(f.read).toHaveBeenCalledTimes(before + 1);
        if (analysis === cold) {
          await act(async () => {
            await f.remove('2');
            notifyConversationVisibilityChanged('owned', 'hidden');
          });
          expect(screen.queryByTestId(photo)).toBeNull();
          expect(f.read).toHaveBeenCalledTimes(before + 1);
        }
      } finally {
        await view.unmount();
      }
    }
    const legacy = { ...original.analysis, possibilityPhotoSources: undefined };
    await store.append({ ...original, id: 'legacy', analysis: legacy });
    const legacyDisplay = await readSavedPossibilityDisplay(
      database,
      'legacy',
      current,
    );
    if (!legacyDisplay || !('analysis' in legacyDisplay))
      throw new Error('Missing legacy standalone original');
    const history = legacyDisplay.analysis;
    const old = await render(
      <ConversationPhotosUsed
        lines={history?.conversationPhotos}
        analysis={history}
      />,
    );
    try {
      expect(screen.queryByTestId(button)).toBeNull();
      expect(screen.getByTestId('disease-conversation-photo-0')).toBeVisible();
    } finally {
      await old.unmount();
    }
  } finally {
    owned = false;
    f.close();
  }
});
