import {
  healthSummaryGenerationStageTimes,
  fixtureNow,
} from './healthSummaryGenerationStageTimes';
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import { restoreHealthSummary } from '../restoreHealthSummary';
import { createHealthSummaryService } from '../healthSummaryService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { consent } from '../featureServiceFixtures';
import {
  allowedCitations,
  responseSchema,
  selectProvider,
} from './healthSummaryGenerationProviders';
/** What the scripted final model response contains. `schema` is the full
 * response envelope; the task's value schema is `properties.value`. */
export type FinalReply = (
  schema: JsonObject,
  allowed: readonly string[],
) => { value: unknown; citations: readonly string[] };
let records: ReturnType<typeof createRecordRepository> | undefined;
/** The workflow's deletion guard opens protected local storage lazily. Tests
 * mock that module with this repository over the same synthetic database. */
export function currentHarnessRecords() {
  if (!records) throw new Error('No synthetic generation is running.');
  return records;
}
const ALL_TOPICS = [
  'measurements',
  'activity',
  'sleep',
  'symptoms',
  'medications',
];
/** Two weeks of synthetic blood pressure, heart rate and steps. */
async function seedRecords(database: Parameters<typeof runMigrations>[0]) {
  const repository = createRecordRepository(database);
  await repository.transaction(async writer => {
    for (let day = 0; day < 14; day++) {
      const at = new Date(
        Date.parse('2026-11-20T08:00:00Z') + day * 86_400_000,
      ).toISOString();
      for (const concept of [
        'heart_rate',
        'step_count',
        'blood pressure systolic',
        'blood pressure diastolic',
      ])
        await writer.put('health_observation', {
          ...healthObservation(`${concept}-${day}`, concept, at),
          ingestedAt: at,
        });
    }
  });
}

/** Runs one synthetic generation with the requested tool and reply fixtures. */
export async function runHealthSummaryGeneration(input: {
  scenario?: {
    replaceDefaultRecords?: typeof seedRecords;
    now?: string;
    timeZone?: string;
    historicalWindow?: JsonObject;
    stockSelection?: boolean;
    acquireStorage?: (
      database: Parameters<typeof createSymptomSummaryStorage>[0],
    ) => Promise<ReturnType<typeof createSymptomSummaryStorage>>;
    read?: (
      read: NonNullable<AiFeatureLocalData['readHealthContext']>,
    ) => NonNullable<AiFeatureLocalData['readHealthContext']>;
    invoke?: (
      service: ReturnType<typeof createHealthSummaryService>,
    ) => ReturnType<ReturnType<typeof createHealthSummaryService>>;
  };
  withDocument: boolean;
  extraDocuments?: { count: number; examAt?: string };
  cancelBeforeSave?: boolean;
  /** Extends the initialized fixture without changing the ordinary default records. */
  seedAdditionalRecords?: typeof seedRecords;
  reopen?: boolean;
  topics?: readonly string[];
  provider?: 'on-device' | 'remote';
  reply: FinalReply;
  modelMs?: number;
  retireDocumentBeforeReply?: boolean;
  requestUnavailableMemory?: boolean;
}) {
  const { database, close } = createHealthEvidenceTestDatabase();
  const diagnostics: string[] = [];
  const previous = NativeModules.OrotProviderDiagnostics;
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    report: (feature: string, stage: string, outcome: string) =>
      diagnostics.push(`${feature}:${stage}:${outcome}`),
  };
  const marks: Record<string, number> = {};
  const model: { start: number; end: number; tool: boolean }[] = [];
  try {
    await runMigrations(database);
    records = createRecordRepository(database);
    await (input.scenario?.replaceDefaultRecords ?? seedRecords)(database);
    await input.seedAdditionalRecords?.(database);
    const document = syntheticCheckupDocument();
    const extraExam =
      input.extraDocuments?.examAt ?? '2026-11-25T00:00:00+00:00';
    const importedAt =
      input.extraDocuments?.examAt ?? '2026-11-26T00:00:00.000Z';
    if (input.withDocument)
      await saveSyntheticDocument(database, document, extraExam, importedAt);
    for (let i = 0; i < (input.extraDocuments?.count ?? 0); i++)
      await saveSyntheticDocument(
        database,
        syntheticCheckupDocument(
          `00000000-0000-4000-8000-${String(i + 100).padStart(12, '0')}`,
          `synthetic-overflow-${i}.pdf`,
        ),
        extraExam,
        importedAt,
      );
    const local = createLocalEvidenceData(database);
    const data = {
      ...local,
      ...(input.scenario?.read
        ? { readHealthContext: input.scenario.read(local.readHealthContext!) }
        : {}),
      repository: createLocalHealthEvidenceRepository(database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: passThroughRag,
    } as AiFeatureLocalData;
    const script: { name: string; arguments: JsonObject }[] =
      input.requestUnavailableMemory
        ? [{ name: 'local-reviewed-memory', arguments: { query: '합성 기억' } }]
        : [
            {
              name: 'local-health-context',
              arguments: {
                topics: [...(input.topics ?? ALL_TOPICS)],
                ...(input.scenario?.historicalWindow
                  ? { window: input.scenario.historicalWindow }
                  : {}),
              },
            },
            ...(input.withDocument
              ? [
                  {
                    name: 'local-medical-documents',
                    arguments: { query: '공복혈당 검진' },
                  },
                ]
              : []),
          ];
    const generate = jest.fn(async (request: LanguageModelRequest) => {
      const start = fixtureNow();
      if (input.modelMs)
        await new Promise<void>(resolve =>
          setTimeout(() => resolve(), input.modelMs),
        );
      const done = request.messages.filter(item => item.role === 'tool').length;
      let response: LanguageModelResponse;
      if (request.tools?.length && done < script.length)
        response = {
          text: '',
          toolCalls: [{ id: `call-${done}`, ...script[done]! }],
          finishReason: 'tool_calls',
        };
      else if (responseSchema(request)) {
        // Providers with research turns get the result branch of a union.
        const schema = responseSchema(request)!;
        const result = Array.isArray(schema.anyOf)
          ? (schema.anyOf as JsonObject[]).find(
              branch =>
                (branch.properties as JsonObject | undefined)?.value !==
                undefined,
            )!
          : schema;
        const reply = input.reply(result, allowedCitations(request));
        if (input.retireDocumentBeforeReply)
          if (!(await records!.delete('source_record', document.id)))
            throw new Error('The synthetic selected document was not removed.');
        const envelope = {
          type: 'result',
          value: reply.value,
          citations: reply.citations,
        };
        response = {
          text: JSON.stringify(envelope),
          structuredOutput: envelope as never,
          toolCalls: [],
          finishReason: 'complete',
        };
      } else
        response = { text: 'ALLOW', toolCalls: [], finishReason: 'complete' };
      model.push({
        start,
        end: fixtureNow(),
        tool: response.toolCalls.length > 0,
      });
      return providerSuccess(response);
    });
    const storage = createSymptomSummaryStorage(database);
    const service = createHealthSummaryService({
      selectedAi: () =>
        selectProvider(
          input.provider ?? 'on-device',
          generate,
          input.scenario?.stockSelection,
        ),
      loadData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
      consent,
      runner: runDiseaseHypothesisAnalysis,
      storage: () =>
        input.scenario?.acquireStorage?.(database) ?? Promise.resolve(storage),
      createRunId: () => 'synthetic-run',
      now: () => input.scenario?.now ?? '2026-12-06T00:00:00.000Z',
      timeZone: () => input.scenario?.timeZone ?? 'UTC',
    });
    marks.start = fixtureNow();
    const controller = new AbortController();
    const outcome = await (input.scenario?.invoke?.(service) ??
      service({ question: '건강 기록 요약' }, controller.signal, {
        onSummarySaveStart: () => {
          marks.saveStart = fixtureNow();
          if (input.cancelBeforeSave) controller.abort();
        },
        onSummarySaveSettled: () => {
          marks.saveEnd = fixtureNow();
        },
      } as never));
    marks.end = fixtureNow();
    const saved = await storage.list();
    marks.displayEnd = fixtureNow();
    const reopened =
      (input.reopen || input.scenario || input.extraDocuments) && saved[0]
        ? await storage.read(saved[0].id)
        : null;
    const restore = (restoreStorage: typeof storage) =>
      'result' in outcome && input.extraDocuments && reopened
        ? restoreHealthSummary({
            reference: outcome.result.reference,
            storage: restoreStorage,
            registry: new LocalEvidenceReferenceRegistry(),
            data,
          })
        : null;
    const restored = await restore(storage);
    const deniedRestore = await restore({
      ...storage,
      readWithStatus: async () => null,
    });
    return {
      outcome,
      saved,
      reopened,
      restored,
      deniedRestore,
      diagnostics,
      modelCalls: model.length,
      stages: healthSummaryGenerationStageTimes(marks, model),
    };
  } finally {
    NativeModules.OrotProviderDiagnostics = previous;
    records = undefined;
    close();
  }
}
