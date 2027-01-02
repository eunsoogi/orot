import {
  extractionFixture,
  foundOutput,
  wireOutput,
} from '../../agent-runtime/__tests__/recap-fixtures';
import { bindRecordingToVisit, loadCurrentRecapInput, readCurrentRecapResult } from '../src';
import { setupAutomatic } from './visitQuestionAutomaticSupport';
import { selectedTextProvider } from '../../../apps/mobile/src/providers/testSupport/selectedTextProvider';
import { createAutomaticRecapService } from '../../../apps/mobile/src/transcription/automaticRecapService';

/** A correction happens after the old cache transaction commits, not inside
 * that transaction or by fabricating an exception from its writer. */
it.each([false, true])(
  'restarts a transcript corrected after caching (remote: %s)',
  async (remote) => {
    const fixture = await setupAutomatic();
    try {
      const sourceId = fixture.result.recordingSourceId;
      await bindRecordingToVisit(fixture.database, sourceId, fixture.result.appointmentId);
      const input = (await loadCurrentRecapInput(fixture.database, sourceId))!;
      const scripted = extractionFixture(input);
      const originalTransaction = fixture.database.transaction.bind(fixture.database);
      let corrected = false;
      const revisedText = '합성 질문입니다. 수정한 답변입니다.';
      const spy = jest.spyOn(fixture.database, 'transaction').mockImplementation(async (task) => {
        let cached = false;
        await originalTransaction(async (sql) =>
          task({
            ...sql,
            async execute(query, parameters) {
              const result = await sql.execute(query, parameters);
              if (query.includes('INSERT INTO recap_results')) cached = true;
              return result;
            },
          }),
        );
        if (cached && !corrected) {
          corrected = true;
          await fixture.records.transcripts.correct(
            input.segments[0].id,
            revisedText,
            '2026-11-06T00:00:00Z',
          );
          const current = (await loadCurrentRecapInput(fixture.database, sourceId))!;
          scripted.generate.mockImplementation(
            extractionFixture(
              current,
              foundOutput(current, 0, {
                question: '합성 질문입니다.',
                answer: '수정한 답변입니다.',
                summary: '수정한 답변',
              }),
            ).generate.getMockImplementation()!,
          );
        }
      });
      try {
        const run = createAutomaticRecapService(fixture.database, scripted.consent, async () =>
          selectedTextProvider(scripted.options.provider, remote, 'selected-model', 'synthetic'),
        );
        expect(await run(sourceId, input.segments, new AbortController().signal)).toEqual({
          status: 'saved',
        });
        expect(corrected).toBe(true);
        expect(scripted.generate).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(scripted.generate.mock.calls[1])).toContain(revisedText);
        expect(JSON.stringify(scripted.generate.mock.calls[1])).not.toContain(
          input.segments[0].text,
        );
        const result = await readCurrentRecapResult(fixture.database, sourceId);
        expect(result?.questions[0].answers[0].quotation).toBe('수정한 답변입니다.');
        expect(JSON.stringify(result)).not.toContain(input.segments[0].text);
        expect(await fixture.official.listForAppointment(input.appointmentId)).toHaveLength(1);
      } finally {
        spy.mockRestore();
      }
    } finally {
      fixture.close();
    }
  },
);

it('projects retired question mappings again in the official transaction after caching', async () => {
  const fixture = await setupAutomatic();
  try {
    const sourceId = fixture.result.recordingSourceId;
    await bindRecordingToVisit(fixture.database, sourceId, fixture.result.appointmentId);
    const first = (await loadCurrentRecapInput(fixture.database, sourceId))!;
    const question = (await fixture.records.get('visit_question', first.questions[0].id))!;
    await fixture.records.put('visit_question', {
      ...question,
      id: 'retired',
      questionText: '삭제할 합성 질문',
    });
    const input = (await loadCurrentRecapInput(fixture.database, sourceId))!;
    const output = foundOutput(input);
    output.questions[1] = wireOutput(input).questions[1];
    const scripted = extractionFixture(input, output);
    let edited = false;
    const original = fixture.database.transaction.bind(fixture.database);
    const spy = jest.spyOn(fixture.database, 'transaction').mockImplementation(async (task) => {
      let cached = false;
      await original(async (sql) =>
        task({
          ...sql,
          async execute(query, parameters) {
            const result = await sql.execute(query, parameters);
            if (query.includes('INSERT INTO recap_results')) cached = true;
            return result;
          },
        }),
      );
      if (cached && !edited) {
        edited = true;
        const old = (await fixture.records.get('visit_question', 'retired'))!;
        await fixture.records.put('visit_question', { ...old, questionText: '수정한 질문' });
      }
    });
    try {
      const run = createAutomaticRecapService(fixture.database, scripted.consent, async () =>
        selectedTextProvider(scripted.options.provider, false, 'selected-model', 'synthetic'),
      );
      expect(await run(sourceId, input.segments, new AbortController().signal)).toEqual({
        status: 'saved',
      });
      expect(edited).toBe(true);
      expect(scripted.generate).toHaveBeenCalledTimes(1);
      const saved = await fixture.official.listForAppointment(input.appointmentId);
      expect(saved.map((item) => item.questionId)).toEqual([first.questions[0].id]);
      const recap = await readCurrentRecapResult(fixture.database, sourceId);
      expect(recap?.preparedQuestions.map((item) => item.id)).toEqual([first.questions[0].id]);
      expect(JSON.stringify(recap)).not.toContain('삭제할 합성 질문');
      expect(JSON.stringify(recap)).not.toContain('수정한 질문');
    } finally {
      spy.mockRestore();
    }
  } finally {
    fixture.close();
  }
});
