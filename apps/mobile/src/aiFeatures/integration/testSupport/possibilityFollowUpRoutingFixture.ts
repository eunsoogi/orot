import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { bindScopedPersonalMemoryReader } from '../../../healthEvidence/scopedPersonalEvidenceRead';
import { screen, within } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { readAvailableHealthContextWindow } from '../../../healthEvidence/healthContext/availableWindow';
import { mapSleepObservationToHealthRecord } from '../../../healthkit/sleep/recordMapper';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { protectedExecutionMock } from '../../../../test-support/conversationExecutionNativeMock';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { createAiFeatureServices } from '../featureServices';
import { localData, memoryRecord } from './featureServiceFixtures';
import { syntheticAbstract } from '../../../ragConversation/testSupport/syntheticLiteraturePublication';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { createMountedShortcutRoundTrip } from './mountedShortcutRoundTrip';

// Share the exact scout, scoped tool and final-answer protocol with the mounted
// first-send tests. The follow-up suite's separate archive owner stays intact.
export { syntheticPossibilityReportWorkflow as syntheticPossibilityFollowUpModel } from './possibilityReportWorkflow';

interface PossibilityReportFixtureOptions {
  readonly mixedDefault?: boolean | 'opaque-source';
  readonly mount?: Parameters<typeof createMountedShortcutRoundTrip>[1];
  readonly protectedMemoryOwner?: true;
  /** Also offer one reviewed memory and one synthetic publication. */
  readonly memoryAndLiterature?: true;
}

/** Mount the caller's real run over one synthetic archive. Dedicated analysis
 * can guard its memory owner without changing the SQLite reader or archive. */
export async function mountPossibilityReportFeature(
  ragRunner: typeof runRagConversationTurn,
  options: PossibilityReportFixtureOptions = {},
) {
  const { mixedDefault = false } = options;
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      const at = '2026-10-02T10:00:00Z';
      if (
        !mixedDefault &&
        !(await repository.get('health_observation', reportObservation.id))
      )
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      if (mixedDefault) {
        await repository.put('symptom_entry', {
          id: 'synthetic-mixed-symptom',
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          description:
            mixedDefault === 'opaque-source' ? '합성 증상 e5' : '합성 증상',
          status: 'active',
        });
        await repository.put(
          'health_observation',
          mapSleepObservationToHealthRecord(
            {
              id: 'synthetic-mixed-sleep',
              stage: 'asleepCore',
              startDate: '2026-10-02T01:00:00Z',
              endDate: '2026-10-02T07:00:00Z',
              categoryValue: 3,
              source: {
                identifier: 'synthetic-local-sleep',
                name: 'synthetic',
              },
            },
            at,
          ),
        );
      }
      let availability = 0;
      const owner =
        options.protectedMemoryOwner && !options.mount?.scopedMutation
          ? guardedNativeDatabase(database)
          : database;
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === owner);
      const memories = options.memoryAndLiterature ? [memoryRecord(1)] : [];
      const archive = new SqlCipherAgentMemoryStorage(database);
      if (memories.length && !(await archive.listRecords()).length)
        for (const memory of memories) await archive.append(memory);
      const local = localData(memories).data;
      const data: AiFeatureLocalData = {
        ...local,
        ...(options.mount?.scopedMutation
          ? createLocalEvidenceData(database)
          : {}),
        readHealthContext: createHealthContextReader(database),
        ...(mixedDefault && {
          resolveHealthContextWindow: (signal?: AbortSignal) =>
            readAvailableHealthContextWindow(
              database,
              signal,
              `2026-10-03T10:00:0${1 + availability++}.000Z`,
              'UTC',
            ),
        }),

        repository: {
          ...local.repository,
          readRecord: repository.get.bind(repository),
        },
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      };
      if (options.mount?.scopedMutation) bindScopedPersonalMemoryReader(data);
      const dependencies = {
        ragRunner,
        loadLocalData: async () => data,
        externalQueryConsent: {
          authorize: async () =>
            options.memoryAndLiterature
              ? ('authorized' as const)
              : ('denied' as const),
          isAuthorizationCurrent: () => true,
        },
        ...(options.memoryAndLiterature && {
          externalEvidence: {
            search: async () => ({
              status: 'available' as const,
              publications: [syntheticAbstract],
            }),
          },
        }),
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    },
    options.mount ?? { archiveOwner: true, overview: true },
  );
  const protectedDataAvailable = async () => true;
  const activeDevice = protectedExecutionMock(
    () => protectedDataAvailable,
  ).conversationExecutionNative();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...activeDevice,
    protectedDataAvailable,
    subscribe: () => () => {},
    currentPhase: () => 'active',
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  return feature;
}

/** Preserve the follow-up suite's seeded mixed-source variants. */
export function mountPossibilityFollowUpFeature(
  ragRunner: typeof runRagConversationTurn,
  mixedDefault: boolean | 'opaque-source' = false,
) {
  return mountPossibilityReportFeature(ragRunner, { mixedDefault });
}

export async function expectOrdinaryHistory(phrase: string) {
  const transcript = await screen.findByTestId(
    'conversation-read-only-transcript',
  );
  expect(
    await within(transcript).findByText(phrase, {}, { timeout: 10000 }),
  ).toBeVisible();
  expect(
    screen
      .queryAllByTestId('report-a2ui-surface')
      .some(row => Boolean(within(row).queryByText(phrase))),
  ).toBe(false);
}
