// Synthetic data only. A saved question keeps a mark for each cited document
// with no confirmed exam date; questions saved before the mark read unchanged.
import { NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { VisitQuestionGenerationSchema } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  appointment,
  candidate,
  citation,
  evidenceSpan,
  sourceRecord,
  input,
  repository,
} from '../../../agent/visitQuestions/testing/persistenceFixtures';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';
import { documentCaveatText } from '../../../nextVisitQuestions/documentCaveat';
import { restoreSavedVisitQuestions } from '../savedVisitQuestions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

declare const require: (specifier: string) => unknown;
const { createHash } = require('node:crypto') as {
  createHash(algorithm: string): {
    update(text: string): { digest(encoding: string): string };
  };
};

const envelope = (examDate: string | null) =>
  `medical_document: ${JSON.stringify({
    title: 'synthetic-checkup.pdf',
    examDate,
    examDateStatus: examDate ? 'user_confirmed' : 'unknown',
    importedAt: '2035-03-10T09:00:00.000Z',
    lines: ['합성 검사 문장'],
  })}`;

beforeEach(() => {
  NativeModules.OrotConsentFingerprint = {
    sha256: jest.fn(async (text: string) =>
      createHash('sha256').update(text).digest('hex'),
    ),
  };
});
afterEach(() => {
  delete NativeModules.OrotConsentFingerprint;
});

async function withDatabase(
  run: (helpers: {
    save: (content: string) => ReturnType<typeof saveReviewedVisitQuestions>;
    restore: () => ReturnType<typeof restoreSavedVisitQuestions>;
    records: ReturnType<typeof createRecordRepository>;
  }) => Promise<void>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-document-generation-'));
  const path = join(directory, 'records.sqlite');
  let connection = openSqliteTestDatabase(path);
  try {
    await runMigrations(connection.database);
    const records = createRecordRepository(connection.database);
    await records.put('appointment', appointment);
    await records.put('source_record', sourceRecord as never);
    await records.put('evidence_span', evidenceSpan as never);
    await run({
      records,
      save: content =>
        saveReviewedVisitQuestions({
          ...input(repository()),
          questions: [{ ...candidate, citations: [{ ...citation, content }] }],
          repository: records,
          generationCaveats: ['incomplete_coverage'],
        }),
      restore: () => {
        // Read back through a fresh connection, as after reopening the app.
        connection.close();
        connection = openSqliteTestDatabase(path);
        return restoreSavedVisitQuestions({
          appointmentId: appointment.id,
          records: createRecordRepository(connection.database),
          sourceReader: {
            querySource: async () => ({
              status: 'available',
              complete: true,
              records: [],
            }),
          } as never,
          registry: new LocalEvidenceReferenceRegistry(),
        });
      },
    });
  } finally {
    connection.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test('marks a cited undated document so the saved question still counts it', () =>
  withDatabase(async ({ save, restore }) => {
    const saved = await save(envelope(null));
    expect(saved.questions[0]?.generation?.sources[0]).toMatchObject({
      sourceId: citation.sourceId,
      examDateUnknown: true,
    });
    expect(JSON.stringify(saved.questions[0]?.generation)).not.toContain(
      '합성 검사 문장',
    );
    const restored = await restore();
    expect(restored.caveats).toEqual(['incomplete_coverage']);
    expect(restored.questions[0]?.undatedDocumentIds).toEqual([
      citation.sourceId,
    ]);
    expect(documentCaveatText(restored.questions)).toBe(
      '검사일이 확인되지 않은 문서 1건도 근거로 썼어요. 최근 검사가 아닐 수 있으니 근거에서 문서를 확인해 주세요.',
    );
  }));

test.each([
  ['a confirmed exam date', envelope('2035-02-20')],
  ['another record', citation.content],
])('saves no mark for %s', (_name, content) =>
  withDatabase(async ({ save, restore }) => {
    const saved = await save(content);
    expect(saved.questions[0]?.generation?.sources[0]).not.toHaveProperty(
      'examDateUnknown',
    );
    const restored = await restore();
    expect(restored.questions[0]).not.toHaveProperty('undatedDocumentIds');
    expect(documentCaveatText(restored.questions)).toBeUndefined();
  }),
);

test('a generation saved before the mark existed reads unchanged and gains no notice', () =>
  withDatabase(async ({ save, restore, records }) => {
    const [row] = (await save(envelope(null))).questions;
    // The shape main stored: no mark on any source.
    const old = {
      version: 1 as const,
      caveats: ['incomplete_coverage' as const, 'conflicting_records' as const],
      sources: row!.generation!.sources.map(
        ({ examDateUnknown: _mark, ...source }) => source,
      ),
    };
    expect(VisitQuestionGenerationSchema.parse(old)).toEqual(old);
    await records.put('visit_question', { ...row!, generation: old } as never);
    const restored = await restore();
    expect(restored.caveats).toEqual([
      'incomplete_coverage',
      'conflicting_records',
    ]);
    expect(restored.questions).toHaveLength(1);
    expect(restored.questions[0]).not.toHaveProperty('undatedDocumentIds');
    expect(documentCaveatText(restored.questions)).toBeUndefined();
  }));
