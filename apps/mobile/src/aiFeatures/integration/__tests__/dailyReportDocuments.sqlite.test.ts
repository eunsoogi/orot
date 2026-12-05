// Daily Summary input with imported checkup documents: which documents of the
// report day reach the model, with their name and exam date, and which are left
// out with the reason. Deterministic fake model; real model wording is not
// verified. Synthetic data only.
import { HealthObservationSchema, type SourceRecord } from '@orot/domain';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { makeMedicalDocumentSourceRecord } from '../../../medicalDocuments/medicalDocumentImportRecords';
import { createDailyReportService } from '../dailyReportService';
import { isDailyReportCoverageWarning } from '../dailyReportCoverageMeaning';
import type { SelectedAiResolution } from '../provider';

const NOW = '2035-01-01T12:00:00Z';
const TODAY = '2035-01-01T00:00:00+00:00';
const YESTERDAY = '2034-12-31T00:00:00+00:00';
const IMPORTED_TODAY = '2035-01-01T06:00:00.000Z';
const IMPORTED_YESTERDAY = '2034-12-31T06:00:00.000Z';
const FINDING = '공복혈당 103 mg/dL';
const TITLE = 'synthetic-daily-checkup.pdf';

const heartRate = HealthObservationSchema.parse({
  id: 'synthetic-heart-rate',
  effectiveAt: '2035-01-01T01:00:00Z',
  recordedAt: '2035-01-01T01:00:00Z',
  ingestedAt: '2035-01-01T01:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: 'heart_rate',
  value: { kind: 'quantity', amount: 72, unit: 'count/min' },
});

function selected() {
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false },
    response: {
      text: '{"indexes":[0]}',
      toolCalls: [],
      finishReason: 'complete',
    },
  });
  const selection: SelectedAiResolution = {
    status: 'ready',
    provider,
    modelId: 'synthetic',
    recipient: 'test recipient',
    remoteProcessing: false,
    selection: { providerId: provider.id, modelId: 'synthetic' },
    option: {
      provider,
      modelId: 'synthetic',
      displayName: 'synthetic',
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    },
  };
  return { selection, provider };
}

type Case = {
  heartRate?: boolean;
  examDate?: string;
  importedAt?: string;
  excerpts?: boolean;
  sourceIds?: string[];
  /** Older documents, dated and imported before the report day. */
  history?: number;
};

async function run(options: Case) {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    const repository = createRecordRepository(connection.database);
    if (options.heartRate !== false)
      await repository.put('health_observation', heartRate);
    const document = syntheticCheckupDocument(
      undefined,
      TITLE,
      `종합건강검진 결과 (합성 예시)\n${FINDING}`,
    );
    const importedAt = options.importedAt ?? IMPORTED_TODAY;
    if (options.excerpts === false) {
      // A document whose text extraction produced no excerpt.
      const source: SourceRecord = makeMedicalDocumentSourceRecord(
        document,
        importedAt,
      );
      await repository.put(
        'source_record',
        options.examDate
          ? { ...source, effectiveAt: options.examDate }
          : source,
      );
    } else
      await saveSyntheticDocument(
        connection.database,
        document,
        options.examDate,
        importedAt,
      );
    for (let index = 0; index < (options.history ?? 0); index++)
      await saveSyntheticDocument(
        connection.database,
        syntheticCheckupDocument(
          `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`,
          `synthetic-history-${index}.pdf`,
          `과거 검진 ${index}`,
        ),
        '2034-06-01T00:00:00+00:00',
        '2034-06-01T06:00:00.000Z',
      );
    const { selection, provider } = selected();
    const generate = provider.generate.bind(provider);
    const requests: unknown[] = [];
    provider.generate = async (request: Parameters<typeof generate>[0]) => {
      requests.push(request);
      return generate(request);
    };
    const service = createDailyReportService({
      database: connection.database,
      consent: { authorize: async () => 'authorized' },
      now: () => NOW,
      createRunId: () => 'synthetic-run',
      resolveSelected: async () => selection,
    });
    const result = await service({
      timeZone: 'UTC',
      scope: options.sourceIds ? { sourceIds: options.sourceIds } : {},
      mode: { kind: 'reuse_or_generate' },
      signal: new AbortController().signal,
    });
    const input = JSON.stringify(requests);
    const coverage =
      'context' in result
        ? result.context.sourceSnapshot.coverage.find(
            item => item.source === 'medical_document',
          )
        : undefined;
    return { result, input, calls: requests.length, coverage };
  } finally {
    connection.close();
  }
}

test('a checkup with today’s exam date reaches the model with its name and exam date', async () => {
  const { result, input, coverage } = await run({ examDate: TODAY });
  expect(result.status).toBe('completed');
  expect(input).toContain(FINDING);
  expect(input).toContain(TITLE);
  expect(input).toContain('검사일: 2035-01-01');
  expect(input).toContain('72');
  expect(coverage).toEqual({
    source: 'medical_document',
    status: 'available',
    limitationCodes: [],
  });
});

test('a checkup imported today keeps its earlier exam date, never the import date', async () => {
  const { input } = await run({ examDate: YESTERDAY });
  expect(input).toContain(FINDING);
  expect(input).toContain('검사일: 2034-12-31');
  expect(input).not.toContain('검사일: 2035-01-01');
});

test('a checkup without a confirmed exam date is sent as date unknown, with no estimate', async () => {
  const { input, coverage } = await run({});
  expect(input).toContain(FINDING);
  expect(input).toContain('검사일: 미확인');
  expect(input).not.toMatch(/검사일: \d{4}-/);
  expect(coverage?.limitationCodes).toEqual(['exam_date_unknown']);
});

test('a checkup dated and imported on another day is left out and counted with the reason', async () => {
  const { result, input, coverage } = await run({
    examDate: YESTERDAY,
    importedAt: IMPORTED_YESTERDAY,
  });
  expect(result.status).toBe('completed');
  expect(input).not.toContain(FINDING);
  expect(input).not.toContain(TITLE);
  expect(coverage).toEqual({
    source: 'medical_document',
    status: 'available',
    limitationCodes: ['documents_outside_day'],
  });
  // Documents of other days are not a coverage warning.
  expect(isDailyReportCoverageWarning(coverage!)).toBe(false);
});

test('a checkup with no extracted text is left out and counted as unreadable', async () => {
  const { input, coverage } = await run({ examDate: TODAY, excerpts: false });
  expect(input).not.toContain(TITLE);
  expect(coverage).toEqual({
    source: 'medical_document',
    status: 'partial',
    limitationCodes: ['document_text_unavailable'],
  });
  expect(isDailyReportCoverageWarning(coverage!)).toBe(true);
});

test('a scope limited to other records does not pull in the checkup', async () => {
  const { input, coverage } = await run({
    examDate: TODAY,
    sourceIds: [heartRate.id],
  });
  expect(input).toContain('72');
  expect(input).not.toContain(FINDING);
  expect(coverage).toBeUndefined();
});

test('a day with only a checkup still calls the model with the document', async () => {
  const { result, calls, input } = await run({
    examDate: TODAY,
    heartRate: false,
  });
  expect(calls).toBeGreaterThan(0);
  expect(result.status).toBe('completed');
  expect(input).toContain(FINDING);
});

test.each([100, 101])(
  'a day document is kept with %i older documents, and the older ones are only counted',
  async history => {
    const { result, calls, input, coverage } = await run({
      examDate: TODAY,
      heartRate: false,
      history,
    });
    expect(calls).toBeGreaterThan(0);
    expect(result.status).toBe('completed');
    expect(input).toContain(FINDING);
    expect(input).not.toContain('synthetic-history-');
    expect(coverage).toEqual({
      source: 'medical_document',
      status: 'available',
      limitationCodes: ['documents_outside_day'],
    });
  },
);
