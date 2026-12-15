import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import * as healthContextReader from '../../../healthEvidence/healthContext/reader';
import { attachReadableRecordList } from '../../../storage/readableRecordList';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;

async function load(f: Fixture) {
  return loadSavedVisitQuestionState({
    appointmentId: f.prepared.appointment.id,
    registry: new LocalEvidenceReferenceRegistry(),
    sourceReader: createLocalHealthEvidenceRepository(f.database),
    readHealthContext: f.read,
    // The app's repository, with its display list (secureDatabase).
    records: attachReadableRecordList(f.records, f.database),
  });
}

async function withSaved(work: (f: Fixture) => Promise<void>) {
  const f = await visitHealthFixture('measurements');
  try {
    await f.save();
    await work(f);
  } finally {
    f.close();
    jest.restoreAllMocks();
  }
}

/** #3150: the device showed "저장된 질문을 불러오지 못했어요. 다시 시도해
 * 주세요." (storage_read_failed) after every SQL statement succeeded. */
test('a row another appointment’s older build wrote does not fail this list', () =>
  withSaved(async f => {
    await f.database.execute(
      `INSERT INTO visit_questions (id, effective_at, recorded_at, ingested_at, payload_json)
       SELECT 'synthetic-other-appointment-question', effective_at, recorded_at, ingested_at,
         json_set(payload_json, '$.id', 'synthetic-other-appointment-question',
           '$.appointmentId', 'synthetic-other-appointment', '$.legacyField', 1)
       FROM visit_questions LIMIT 1`,
    );
    const state = await load(f);
    expect(state.status).toBe('ready');
    expect(state.status === 'ready' && state.questions.length).toBeGreaterThan(
      0,
    );
  }));

test('an extra field on a malformed row is invalid, not a retryable storage failure', () =>
  withSaved(async f => {
    await f.database.execute(
      "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.legacyField', 1, '$.priority', 'synthetic-invalid-priority')",
    );
    const state = await load(f);
    expect(state.status === 'error' && state.failureReason).toBe(
      'invalid_question',
    );
  }));

test('a legacy period whose policy check throws is shown as saved, untrusted', () =>
  withSaved(async f => {
    // Saved before period policies (2026-11-18): no policy row yet, so
    // display used to run the full legacy recheck and fail on any error.
    await f.database.execute('DELETE FROM visit_period_policy');
    jest
      .spyOn(healthContextReader, 'readHealthContextReport')
      .mockRejectedValue(new TypeError('synthetic reader failure'));
    const state = await load(f);
    expect(state.status).toBe('ready');
  }));

test.each([
  ['a'.repeat(64), 'unsupported_saved_question_format'],
  ['invalid digest', 'invalid_question'],
] as const)(
  'an unrecognized generation-source field does not admit the stored question (%s)',
  (sourceDigest, failureReason) =>
    withSaved(async f => {
      const stored = {
        version: 1,
        caveats: [],
        sources: [
          {
            sourceKind: 'personal_record',
            sourceId: 'synthetic-reference',
            evidenceId: 'synthetic-evidence',
            sourceDigest,
            evidenceDigest: 'b'.repeat(64),
            futureDisplayMark: true,
          },
        ],
      };
      await f.database.execute(
        "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.generation', json(?))",
        [JSON.stringify(stored)],
      );
      const before = await f.database.execute(
        'SELECT payload_json FROM visit_questions',
      );

      const state = await load(f);
      expect(state).toMatchObject({
        status: 'error',
        failureReason,
        questions: [],
      });
      if (failureReason === 'unsupported_saved_question_format')
        expect(state.status === 'error' && state.message).toContain(
          '오롯을 업데이트',
        );
      expect(
        await f.database.execute('SELECT payload_json FROM visit_questions'),
      ).toEqual(before);
    }),
);

test.each([
  ['the question', '$.futureQuestionField'],
  ['generation metadata', '$.generation.futureGenerationNote'],
  ['a generation source', '$.generation.sources[0].futureSourceMark'],
] as const)(
  'an otherwise valid saved DTO with an extra field in %s asks for an update without opening records',
  (_scope, extraPath) =>
    withSaved(async f => {
      const generation = {
        version: 1,
        caveats: [],
        sources: [
          {
            sourceKind: 'personal_record',
            sourceId: 'synthetic-reference',
            evidenceId: 'synthetic-evidence',
            sourceDigest: 'a'.repeat(64),
            evidenceDigest: 'b'.repeat(64),
          },
        ],
      };
      await f.database.execute(
        "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.generation', json(?))",
        [JSON.stringify(generation)],
      );
      expect((await load(f)).status).toBe('ready');
      await f.database.execute(
        'UPDATE visit_questions SET payload_json = json_set(payload_json, ?, 1)',
        [extraPath],
      );
      const before = await f.database.execute(
        'SELECT payload_json FROM visit_questions',
      );

      const state = await load(f);
      expect(state).toMatchObject({
        status: 'error',
        failureReason: 'unsupported_saved_question_format',
        questions: [],
      });
      expect(state.status === 'error' && state.message).toContain(
        '오롯을 업데이트',
      );
      expect(
        await f.database.execute('SELECT payload_json FROM visit_questions'),
      ).toEqual(before);
    }),
);
