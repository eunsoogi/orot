import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { window } from './healthContextPersistenceFixture';
import { instrumentDatabase, type Trace } from './firstAnswerProfileTrace';

function seed(recordCount: number, at: (index: number) => string) {
  return Array.from({ length: recordCount }, (_, index) => ({
    ...reportObservation,
    id: `synthetic-first-answer-${index}`,
    effectiveAt: at(index),
    recordedAt: at(index),
    ingestedAt: at(index),
    value: {
      kind: 'quantity' as const,
      amount: 60 + (index % 40),
      unit: 'count/min',
    },
  }));
}

/** Production services over the installed storage wiring, with timed reads,
 * saves and tool calls. The caller must mock `openDailyReportDatabase`. */
export async function firstAnswerServices(input: {
  raw: SqlDatabase;
  trace: Trace;
  daily: boolean;
  recordCount: number;
  onOutcome: () => void;
}) {
  const { raw, trace, recordCount } = input;
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  // Match the installed app: one guarded keyed primary with canonical
  // retention setup, exposed to features through the agent-memory facade.
  const owner = guardedNativeDatabase(instrumentDatabase(raw, trace));
  await completeCanonicalLocalStorageSetup(
    owner,
    createRecordRepository(owner),
    () => true,
  );
  const database = agentMemoryDatabaseFacade(owner);
  const repository = createRecordRepository(raw);
  const now = Date.now();
  for (const record of input.daily
    ? seed(recordCount, index =>
        new Date(now - (index + 1) * 5000).toISOString(),
      )
    : seed(recordCount, index =>
        new Date(
          Date.parse(window.fromInclusive) + (index + 1) * 60_000,
        ).toISOString(),
      ))
    await repository.put('health_observation', record);
  jest.mocked(openDailyReportDatabase).mockResolvedValue(database);
  const reader = createHealthContextReader(database);
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    readHealthContext: (...args) =>
      trace.span('tool:health-context', () => reader(...args)),
    manualHistory: createManualHistoryRepository(database),
    repository: {
      ...localData([]).data.repository,
      readRecord: (kind, id) =>
        trace.span('lookup:record', () =>
          createRecordRepository(database).get(kind, id),
        ),
    } as AiFeatureLocalData['repository'],
    openConversationArtifactStorage: async () => {
      const storage = createConversationArtifactStorage(database);
      return new Proxy(storage, {
        get(target, key, receiver) {
          const value: unknown = Reflect.get(target, key, receiver);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            const result: unknown = value.apply(target, args);
            return result instanceof Promise
              ? trace.span('save:conversation', () => result)
              : result;
          };
        },
      });
    },
    summaryArtifactDiscovery: async registry => {
      const discovery = createSummaryArtifactDiscovery({
        database,
        storage: createSymptomSummaryStorage(database),
        registry,
        data,
      });
      return {
        ...discovery,
        read: (...args: Parameters<typeof discovery.read>) =>
          trace.span('lookup:artifact', () => discovery.read(...args)),
      };
    },
  };
  const dependencies = {
    loadLocalData: async () => data,
    summaryStorage: async () => createSymptomSummaryStorage(database),
    externalQueryConsent: { authorize: async () => 'denied' as const },
  };
  const services = createAiFeatureServices(consent, dependencies);
  const send = services.sendRagMessage;
  services.sendRagMessage = async (...args) => {
    const result = await send(...args);
    input.onOutcome();
    return result;
  };
  return { services, dependencies, consent };
}
