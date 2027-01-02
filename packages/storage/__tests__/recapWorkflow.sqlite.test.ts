import { extractTranscriptRecap } from '@orot/agent-runtime';
import {
  extractionFixture,
  foundOutput,
  holdRecapReply,
} from '../../agent-runtime/__tests__/recap-fixtures';
import {
  bindRecordingToVisit,
  cacheRecapResult,
  loadCurrentRecapInput,
  markRecapSaved,
  readCurrentRecapResult,
} from '../src';
import { setupAutomatic } from './visitQuestionAutomaticSupport';
import { selectedTextProvider } from '../../../apps/mobile/src/providers/testSupport/selectedTextProvider';
import type { SqlExecutor } from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAutomaticRecapService } from '../../../apps/mobile/src/transcription/automaticRecapService';

jest.mock('../../../apps/mobile/src/aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));

it('automatically analyzes and saves through the app service without a confirmation action', async () => {
  const fixture = await setupAutomatic();
  try {
    const sourceId = fixture.result.recordingSourceId;
    await bindRecordingToVisit(fixture.database, sourceId, fixture.result.appointmentId);
    const input = (await loadCurrentRecapInput(fixture.database, sourceId))!;
    const scripted = extractionFixture(input);
    const {
      resolveSelectedAiProvider,
    } = require('../../../apps/mobile/src/aiFeatures/integration/provider');
    resolveSelectedAiProvider.mockResolvedValue(
      selectedTextProvider(scripted.options.provider, false, 'selected-model', 'synthetic'),
    );
    const run = createAutomaticRecapService(fixture.database, scripted.consent);
    const signal = new AbortController().signal;
    const first = run(sourceId, input.segments, signal);
    const duplicate = run(sourceId, input.segments, signal);
    expect(await Promise.all([first, duplicate])).toEqual([
      { status: 'saved' },
      { status: 'saved' },
    ]);
    expect(await run(sourceId, input.segments, signal)).toEqual({ status: 'saved' });
    expect(scripted.generate).toHaveBeenCalledTimes(1);
    expect(await fixture.official.listForAppointment(input.appointmentId)).toHaveLength(1);
    expect((await fixture.database.execute('SELECT saved FROM recap_results')).rows[0].saved).toBe(
      1,
    );
  } finally {
    fixture.close();
  }
});

it('does not persist a late model response after cancellation', async () => {
  const fixture = await setupAutomatic();
  try {
    const sourceId = fixture.result.recordingSourceId;
    await bindRecordingToVisit(fixture.database, sourceId, fixture.result.appointmentId);
    const input = (await loadCurrentRecapInput(fixture.database, sourceId))!;
    const scripted = extractionFixture(input);
    let finished!: () => void;
    const finishedProvider = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const { entered, release } = holdRecapReply(scripted.generate, finished);
    const {
      resolveSelectedAiProvider,
    } = require('../../../apps/mobile/src/aiFeatures/integration/provider');
    resolveSelectedAiProvider.mockResolvedValue(
      selectedTextProvider(scripted.options.provider, false, 'selected-model', 'synthetic'),
    );
    const run = createAutomaticRecapService(fixture.database, scripted.consent);
    const controller = new AbortController();
    const pending = run(sourceId, input.segments, controller.signal);
    await entered;
    controller.abort();
    expect(await pending).toEqual({ status: 'cancelled' });
    release();
    await finishedProvider;
    expect(await fixture.official.listForAppointment(input.appointmentId)).toHaveLength(0);
    expect(
      (await fixture.database.execute('SELECT recording_id FROM recap_results')).rows,
    ).toHaveLength(0);
  } finally {
    fixture.close();
  }
});

it.each([
  ['question-added', false],
  ['question-added', true],
  ['transcript-corrected', false],
  ['transcript-corrected', true],
] as const)('saves the recap after %s during analysis (remote: %s)', async (change, remote) => {
  const fixture = await setupAutomatic();
  try {
    const sourceId = fixture.result.recordingSourceId;
    await bindRecordingToVisit(fixture.database, sourceId, fixture.result.appointmentId);
    const input = (await loadCurrentRecapInput(fixture.database, sourceId))!;
    const scripted = extractionFixture(input);
    const { entered, release } = holdRecapReply(scripted.generate);
    const run = createAutomaticRecapService(fixture.database, scripted.consent, async () =>
      selectedTextProvider(scripted.options.provider, remote, 'selected-model', 'synthetic'),
    );
    const pending = run(sourceId, input.segments, new AbortController().signal);
    await entered;
    const corrected = '합성 질문입니다. 수정한 답변입니다.';
    if (change === 'question-added') {
      const question = (await fixture.records.get('visit_question', input.questions[0].id))!;
      await fixture.records.put('visit_question', {
        ...question,
        id: 'new-question',
        questionText: '추가한 질문입니다.',
      });
    } else {
      await fixture.records.transcripts.correct(
        input.segments[0].id,
        corrected,
        '2026-11-06T00:00:00Z',
      );
      const current = (await loadCurrentRecapInput(fixture.database, sourceId))!;
      const output = foundOutput(current, 0, {
        question: '합성 질문입니다.',
        answer: '수정한 답변입니다.',
        summary: '수정한 답변',
      });
      scripted.generate.mockImplementation(
        extractionFixture(current, output).generate.getMockImplementation()!,
      );
    }
    release();
    expect(await pending).toEqual({ status: 'saved' });
    expect(scripted.generate).toHaveBeenCalledTimes(change === 'question-added' ? 1 : 2);
    const saved = await fixture.official.listForAppointment(input.appointmentId);
    expect(saved.map((record) => record.questionId)).toEqual([input.questions[0].id]);
    const result = await readCurrentRecapResult(fixture.database, sourceId);
    expect(result?.preparedQuestions).toEqual(
      input.questions.map(({ id, questionText, revision }) => ({ id, questionText, revision })),
    );
    expect((await fixture.database.execute('SELECT saved FROM recap_results')).rows[0]?.saved).toBe(
      1,
    );
    if (change === 'transcript-corrected') {
      expect(result?.questions[0].answers[0].quotation).toBe('수정한 답변입니다.');
      expect(JSON.stringify(result)).not.toContain(input.segments[0].text);
      expect(JSON.stringify(scripted.generate.mock.calls[1])).toContain(corrected);
      expect(JSON.stringify(scripted.generate.mock.calls[1])).not.toContain(input.segments[0].text);
    }
  } finally {
    fixture.close();
  }
});

it('runs the runtime extractor with a scripted provider and commits its result to SQLite', async () => {
  const fixture = await setupAutomatic();
  const { database } = fixture;
  const sourceId = fixture.result.recordingSourceId;
  await bindRecordingToVisit(database, sourceId, fixture.result.appointmentId);
  const input = (await loadCurrentRecapInput(database, sourceId))!;
  const scripted = extractionFixture(input);
  const outcome = await extractTranscriptRecap({
    ...scripted.options,
    isCurrent: async (snapshot) =>
      JSON.stringify(snapshot) === JSON.stringify(await loadCurrentRecapInput(database, sourceId)),
  });
  expect(outcome.status).toBe('result');
  if (outcome.status !== 'result') throw new Error('Expected validated extraction');
  await cacheRecapResult(database, outcome.value);
  const guard = {
    loadCurrentInput: async (sql: SqlExecutor) => (await loadCurrentRecapInput(sql, sourceId))!,
  };
  const [saved] = await fixture.official.saveAutomatic(outcome.value, guard);
  expect(await fixture.official.saveAutomatic(outcome.value, guard)).toEqual([saved]);
  const edited = await fixture.official.edit({
    id: saved.id,
    expectedRevision: saved.revision,
    answer: '직접 수정',
  });
  expect(await fixture.official.saveAutomatic(outcome.value, guard)).toEqual([edited]);
  expect(await fixture.official.history(saved.id)).toEqual([saved, edited]);
  await markRecapSaved(database, outcome.value);
  expect(await readCurrentRecapResult(database, sourceId)).toEqual(outcome.value);
  expect(await fixture.official.listForAppointment(input.appointmentId)).toHaveLength(1);
  expect(scripted.generate).toHaveBeenCalledTimes(1);
  await fixture.records.transcripts.correct(
    input.segments[0].id,
    `${input.segments[0].text} 추가`,
    '2026-11-06T00:00:00Z',
  );
  const updatedInput = (await loadCurrentRecapInput(database, sourceId))!;
  const reanalysis = await extractTranscriptRecap(extractionFixture(updatedInput).options);
  if (reanalysis.status !== 'result') throw new Error('Expected validated reanalysis');
  await expect(fixture.official.saveAutomatic(reanalysis.value, guard)).rejects.toThrow(
    'preserve the user edit',
  );
  expect(await fixture.official.history(saved.id)).toEqual([saved, edited]);
  fixture.close();
});

it('reopens a committed result and its official record from a real SQLite file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-recap-test-'));
  const path = join(directory, 'records.sqlite');
  try {
    const fixture = await setupAutomatic(path);
    const sourceId = fixture.result.recordingSourceId;
    await bindRecordingToVisit(fixture.database, sourceId, fixture.result.appointmentId);
    const input = (await loadCurrentRecapInput(fixture.database, sourceId))!;
    const scripted = extractionFixture(input);
    const outcome = await extractTranscriptRecap(scripted.options);
    if (outcome.status !== 'result') throw new Error('Expected validated extraction');
    await cacheRecapResult(fixture.database, outcome.value);
    await fixture.official.saveAutomatic(outcome.value, {
      loadCurrentInput: async (sql) => (await loadCurrentRecapInput(sql, sourceId))!,
    });
    await markRecapSaved(fixture.database, outcome.value);
    fixture.close();
    const reopened = openSqliteTestDatabase(path);
    expect(await readCurrentRecapResult(reopened.database, sourceId)).toEqual(outcome.value);
    const rows = await reopened.database.execute('SELECT payload_json FROM visit_question_records');
    expect(rows.rows).toHaveLength(1);
    expect((await reopened.database.execute('SELECT saved FROM recap_results')).rows[0].saved).toBe(
      1,
    );
    reopened.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
