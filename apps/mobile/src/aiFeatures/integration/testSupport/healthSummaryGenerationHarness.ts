// Host harness for the private Health Record Summary generation path. All
// records and documents are synthetic, and the on-device model is a scripted
// stand-in: no real model is called. It runs the production service and the
// real workflow runner over SQLite, and records closed stage timings only.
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

/**
 * Runs one generation. The stand-in reads all topics, then searches documents
 * when `withDocument`, then answers with `reply`. `modelMs` delays each model
 * call so model wait can be separated from Orot-owned stages.
 */
export async function runHealthSummaryGeneration(input: {
  withDocument: boolean;
  topics?: readonly string[];
  /** `on-device` uses the Apple adapter; `remote` a cloud adapter stand-in. */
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
    await seedRecords(database);
    const document = syntheticCheckupDocument();
    if (input.withDocument)
      await saveSyntheticDocument(
        database,
        document,
        '2026-11-25T00:00:00+00:00',
        '2026-11-26T00:00:00.000Z',
      );
    const data = {
      ...createLocalEvidenceData(database),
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
              arguments: { topics: [...(input.topics ?? ALL_TOPICS)] },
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
      const start = performance.now();
      if (input.modelMs)
        await new Promise(resolve => setTimeout(resolve, input.modelMs));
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
        end: performance.now(),
        tool: response.toolCalls.length > 0,
      });
      return providerSuccess(response);
    });
    const storage = createSymptomSummaryStorage(database);
    const service = createHealthSummaryService({
      selectedAi: () => selectProvider(input.provider ?? 'on-device', generate),
      loadData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
      consent,
      runner: runDiseaseHypothesisAnalysis,
      storage: async () => storage,
      createRunId: () => 'synthetic-run',
      now: () => '2026-12-06T00:00:00.000Z',
      timeZone: () => 'UTC',
    });
    marks.start = performance.now();
    const outcome = await service(
      { question: '건강 기록 요약' },
      new AbortController().signal,
      {
        onSummarySaveStart: () => {
          marks.saveStart = performance.now();
        },
        onSummarySaveSettled: () => {
          marks.saveEnd = performance.now();
        },
      } as never,
    );
    marks.end = performance.now();
    // First display reads the committed row as saved, with no source checks.
    const saved = await storage.list();
    marks.displayEnd = performance.now();
    return {
      outcome,
      saved,
      diagnostics,
      modelCalls: model.length,
      stages: stageTimes(marks, model),
    };
  } finally {
    NativeModules.OrotProviderDiagnostics = previous;
    records = undefined;
    close();
  }
}

/** Orot-owned stages exclude model time; durations are host milliseconds. */
function stageTimes(
  marks: Record<string, number>,
  model: readonly { start: number; end: number; tool: boolean }[],
) {
  const final = model.filter(call => !call.tool);
  const lastModelEnd = model.at(-1)?.end ?? marks.end!;
  let toolRounds = 0;
  for (let index = 1; index < model.length; index++)
    toolRounds += model[index]!.start - model[index - 1]!.end;
  return {
    contextPreparation: (model[0]?.start ?? marks.end!) - marks.start!,
    modelWait: model.reduce((sum, call) => sum + call.end - call.start, 0),
    firstModelResponse: model[0] ? model[0].end - model[0].start : 0,
    toolAndRetryRounds: toolRounds,
    finalAttempts: final.length,
    validation: (marks.saveStart ?? marks.end!) - lastModelEnd,
    save: marks.saveStart ? marks.saveEnd! - marks.saveStart : 0,
    displayRead: marks.displayEnd! - marks.end!,
    total: marks.end! - marks.start!,
  };
}
