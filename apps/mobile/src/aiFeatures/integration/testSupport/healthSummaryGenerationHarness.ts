import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import type { HealthSummaryGenerationInput } from './healthSummaryGenerationInput';
export type { FinalReply } from './healthSummaryGenerationInput';
import {
  healthSummaryGenerationStageTimes,
  fixtureNow,
} from './healthSummaryGenerationStageTimes';
import { installProviderDiagnosticsBridge } from '../../../../test-support/providerDiagnosticsBridge';
import { createRecordRepository } from '@orot/storage';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { passThroughRag } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import {
  seedRecords,
  seedSummaryDocuments,
} from './healthSummaryGenerationRecords';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { traceSummaryAdmissionRunner } from './healthSummaryAdmissionTrace';
import { restoreHealthSummary } from '../restoreHealthSummary';
import { createHealthSummaryService } from '../healthSummaryService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { consent } from './featureServiceFixtures';
import {
  allowedCitations,
  responseSchema,
  selectProvider,
} from './healthSummaryGenerationProviders';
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
/** Runs one synthetic generation with the requested tool and reply fixtures. */
export async function runHealthSummaryGeneration(
  input: HealthSummaryGenerationInput,
  traceAdmission = false,
) {
  const { database, close } = createHealthEvidenceTestDatabase();
  const diagnostics: string[] = [];
  const restoreDiagnostics = installProviderDiagnosticsBridge(
    (feature: string, stage: string, outcome: string) =>
      diagnostics.push(`${feature}:${stage}:${outcome}`),
  );
  const marks: Record<string, number> = {};
  const model: { start: number; end: number; final: boolean }[] = [];
  const requestStages: (
    'lookup' | 'readiness' | 'source-selector' | 'other'
  )[] = [];
  try {
    await prepareBorrowedDatabase(database);
    records = createRecordRepository(database);
    await (input.scenario?.replaceDefaultRecords ?? seedRecords)(database);
    await input.seedAdditionalRecords?.(database);
    const document = await seedSummaryDocuments(database, input);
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
      let finalAttempt = false;
      if (request.tools?.length && done < script.length) {
        requestStages.push('lookup');
        response = {
          text: '',
          toolCalls: [{ id: `call-${done}`, ...script[done]! }],
          finishReason: 'tool_calls',
        };
      } else if (
        request.messages[0]?.role === 'system' &&
        typeof request.messages[0].content === 'string' &&
        request.messages[0].content.startsWith(
          'Decide if the supplied evidence supports a bounded answer',
        )
      ) {
        requestStages.push('readiness');
        response = {
          text: '{"decision":"ready_to_finalize"}',
          toolCalls: [],
          finishReason: 'complete',
        };
      } else if (responseSchema(request)) {
        finalAttempt = true;
        // Providers with research turns get the result branch of a union.
        const schema = responseSchema(request)!;
        const result = Array.isArray(schema.anyOf)
          ? (schema.anyOf as JsonObject[]).find(
              branch =>
                (branch.properties as JsonObject | undefined)?.value !==
                undefined,
            )!
          : schema;
        const value = (result.properties as JsonObject | undefined)?.value as
          JsonObject | undefined;
        const selector = (value?.properties as JsonObject | undefined)
          ?.recordSummaries as JsonObject | undefined;
        requestStages.push(
          !request.tools?.length &&
            selector &&
            Object.keys(selector.properties ?? {}).length === 1
            ? 'source-selector'
            : 'other',
        );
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
      } else {
        requestStages.push('other');
        response = { text: 'ALLOW', toolCalls: [], finishReason: 'complete' };
      }
      model.push({
        start,
        end: fixtureNow(),
        final: finalAttempt,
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
      runner: traceSummaryAdmissionRunner(diagnostics, traceAdmission),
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
      requestStages,
      stages: healthSummaryGenerationStageTimes(marks, model),
    };
  } finally {
    restoreDiagnostics();
    records = undefined;
    close();
  }
}
