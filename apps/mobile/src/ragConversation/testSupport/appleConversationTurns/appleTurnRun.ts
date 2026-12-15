import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import {
  localData,
  selectionStore,
} from '../../../aiFeatures/integration/featureServiceFixtures';
import type { AiFeatureLocalData } from '../../../aiFeatures/integration/localData';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { SYNTHETIC_HEALTH_TIME_ZONE } from '../../../healthEvidence/healthContext/testSupport/healthToolLatency/syntheticHealthShapes';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { RagConversationObserver } from '../../conversationObserver';
import type { AppleTurnScenario } from './appleTurnScenarios';

export interface AppleTurnOutcome {
  readonly status: string;
  readonly startedAt: number;
  /** First reviewed opening or first answer text the observer received. */
  readonly firstVisibleAt?: number;
  readonly firstVisibleKind?: 'first_reply' | 'answer' | 'final';
  readonly finishedAt: number;
}

const { performance: clock } = require('node:perf_hooks') as {
  performance: { timeOrigin: number; now(): number };
};
/** Epoch milliseconds from the process clock, aligned with the host's times. */
const now = () => clock.timeOrigin + clock.now();

/** Production Conversation services over a synthetic health database. Memory,
 * documents and personal search use the existing empty in-memory fixtures. */
export async function appleTurnServices(raw: SqlDatabase) {
  const owner = guardedNativeDatabase(raw);
  await completeCanonicalLocalStorageSetup(
    owner,
    createRecordRepository(owner),
    () => true,
  );
  const database = agentMemoryDatabaseFacade(owner);
  const evidence = createLocalEvidenceData(database);
  const resolveWindow = evidence.resolveHealthContextWindow!;
  // As in firstAnswerProfileServices: the real health-context reader and
  // window over the synthetic records; other sources keep the empty fixtures.
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    readHealthContext: evidence.readHealthContext,
    manualHistory: evidence.manualHistory,
    // The synthetic calendar belongs to one fixed zone, as in the #3868 harness.
    resolveHealthContextWindow: (signal, endAt) =>
      resolveWindow(signal, endAt, SYNTHETIC_HEALTH_TIME_ZONE),
    openConversationArtifactStorage: async () =>
      createConversationArtifactStorage(database),
  };
  const selection = {
    providerId: APPLE_PROVIDER_ID,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  };
  return createAiFeatureServices(
    { authorize: async () => 'authorized' },
    {
      selectedAi: { selectionStore: selectionStore(selection) },
      loadLocalData: async () => data,
      summaryStorage: async () => createSymptomSummaryStorage(database),
      externalQueryConsent: { authorize: async () => 'denied' },
    },
  );
}

/** One composer turn with model template choice and a streamed answer, as the
 * Conversation screen sends it. */
export async function runAppleTurn(
  services: Awaited<ReturnType<typeof appleTurnServices>>,
  scenario: AppleTurnScenario,
  index: number,
): Promise<AppleTurnOutcome> {
  const current = () => true;
  let firstVisibleAt: number | undefined;
  let firstVisibleKind: AppleTurnOutcome['firstVisibleKind'];
  const observer: RagConversationObserver = {
    inputOrigin: 'composer',
    retentionRequestId: `apple-turn-${scenario.id}-${index}`,
    templateProposalOwner: {
      providerId: APPLE_PROVIDER_ID,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
      current,
      recheck: async () => true,
      watch: () => () => {},
    },
    modelTemplateAdmission: { current, today: null },
    onTaskStreamEvent: event => {
      if (firstVisibleAt !== undefined) return;
      if (event.type === 'initial_response' && event.text) {
        firstVisibleAt = now();
        firstVisibleKind = 'first_reply';
      } else if (
        (event.type === 'text_delta' || event.type === 'text_snapshot') &&
        event.text
      ) {
        firstVisibleAt = now();
        firstVisibleKind = 'answer';
      }
    },
  };
  const startedAt = now();
  const result = await services.sendRagMessage(
    scenario.question,
    scenario.history.map(turn => ({ ...turn })),
    new AbortController().signal,
    observer,
  );
  const finishedAt = now();
  const status =
    result.status === 'failure'
      ? `failure:${'kind' in result ? result.kind : 'unknown'}`
      : result.status;
  // Without a streamed opening or answer text, a reply appears when the turn ends.
  if (firstVisibleAt === undefined && result.status !== 'failure') {
    firstVisibleAt = finishedAt;
    firstVisibleKind = 'final';
  }
  return { status, startedAt, firstVisibleAt, firstVisibleKind, finishedAt };
}
