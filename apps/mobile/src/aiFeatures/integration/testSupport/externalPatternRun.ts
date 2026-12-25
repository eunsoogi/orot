import type { SqlDatabase } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import {
  healthPatternPlanFor,
  type HealthPatternPlan,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import * as resolver from '../../../providers/selection/resolveSelectedAiProvider';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { seedDensePatternObservations } from '../../../routes/overview/testSupport/seedDensePatternObservations';
import { bindCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { unlockedForegroundApp } from './unlockedForegroundApp';
import { createAiFeatureServices } from '../featureServices';
import type { ReportModel } from './reportRoutes';
import { stopControl } from './silentReply';
import { dailyTestConsent } from './dailyTestConsent';
import { localData } from './featureServiceFixtures';

const window = {
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-29T00:00:00.000Z',
  timeZone: 'UTC',
};
const patternSessionId = 'external-pattern';
export const patternTurnId = 'external-pattern-turn';
export const patternQuestion = '합성 체중과 혈압 비교';

/** Weight and blood pressure of the last days before the period ends. */
export async function seedPatternDays(database: SqlDatabase, days: number) {
  const end = Date.parse(window.toExclusive);
  const records = createRecordRepository(database);
  await seedDensePatternObservations(
    {
      ...records,
      put: async (kind, row) => {
        if (Date.parse(row.effectiveAt!) >= end - days * 86_400_000)
          await records.put(kind, row);
      },
    } as typeof records,
    new Date(end),
    1,
    'dense',
  );
}

/** A second connection to the saved file. */
export function committedPatternReader(
  sibling: ReturnType<typeof openFinalSaveSqlite>['sibling'],
): SqlDatabase {
  const execute: SqlDatabase['execute'] = async (sql, parameters = []) => ({
    rows: sibling.prepare(sql).all(...parameters),
  });
  return {
    execute,
    async transaction(work) {
      await work({ execute } as Parameters<typeof work>[0]);
    },
  };
}

/** Launches the production Health Pattern route with one selected model. Its
 * saved selection is given; the provider suites cover loading that selection. */
export async function runExternalPattern(
  database: SqlDatabase,
  { provider, modelId, remote }: ReportModel,
  /** What a read of the offered tools can reach. */
  readable: Partial<ReturnType<typeof localData>['data']> = {},
  /** Four weeks that hold the records, and what is compared in them. */
  asked: Readonly<{ window: typeof window; plan: HealthPatternPlan }> = {
    window,
    plan: healthPatternPlanFor(
      'body-mass',
      'systolic-pressure',
      'same_civil_day',
      'lower_vs_upper_observed',
    )!,
  },
) {
  const selected = {
    ...selectedTextProvider(provider, remote, modelId),
    // The device model proves that the saved choice still owns the run.
    ...(remote
      ? {}
      : {
          onDeviceSelectionWitness: {
            isCurrent: () => true,
            subscribe: () => () => {},
          },
        }),
  };
  jest.spyOn(resolver, 'resolveSelectedAiProvider').mockResolvedValue(selected);
  const restore = unlockedForegroundApp();
  const controller = new AbortController();
  stopControl().signal.addEventListener('abort', () => controller.abort());
  let sessions: ReturnType<typeof createConversationSessions> | undefined;
  try {
    bindCanonicalEvidenceOwner(() => database);
    const consent = dailyTestConsent();
    markSettingsOnlyExecutionConsent(consent);
    const services = createAiFeatureServices(consent, {
      loadLocalData: async () => ({ ...localData([]).data, ...readable }),
    });
    const storage = createConversationArtifactStorage(database);
    await storage.createSession(
      patternSessionId,
      await storage.currentGeneration(),
    );
    await initializeMemoryOnlyTempStore(database);
    sessions = createConversationSessions({
      continuousSession: async () => ({
        id: patternSessionId,
        version: 0,
        updatedAt: window.toExclusive,
        model: { providerId: provider.id, modelId },
      }),
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => patternTurnId,
        now: () => window.toExclusive,
      }),
      restoreSession: async () => [],
    });
    sessions.setRootConversationVisible(true);
    await sessions.synchronizeModel();
    const active = {
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted,
    };
    const owner = await services.healthPatternRoute?.acquire({
      store: sessions,
      ...active,
      retire: () => controller.abort(),
    });
    if (!owner) throw new Error('Missing Health Pattern authority.');
    const result = await owner.launch(
      {
        plan: asked.plan,
        question: patternQuestion,
      },
      asked.window,
      { weeks: 4, ...active },
    );
    return { result, authorize: consent.authorize };
  } finally {
    controller.abort();
    sessions?.dispose();
    bindCanonicalEvidenceOwner(() => undefined);
    restore();
  }
}
