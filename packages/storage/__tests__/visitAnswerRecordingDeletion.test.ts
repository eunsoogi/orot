import {
  cacheRecapResult,
  loadCurrentRecapInput,
  readCurrentRecapResult,
  visitRecordOutlivedSource,
} from '../src';
import { answer, answers, documentId, listWithAnswers } from './visitAnswerSourceDeletionSupport';

test('a deleted recording takes its transcript and AI answer, and leaves what the person wrote', async () => {
  const x = await listWithAnswers();
  try {
    const manual = await x.saveManual();
    const automatic = await x.saveAutomatic();
    await x.records.sourceRecords.delete(x.recordingId);
    expect(await answers(x)).toEqual([manual]);
    expect(await x.official.history(automatic.id)).toEqual([]);
    expect(await x.records.get('visit_question', x.question.id)).toEqual(x.question);
    // The list does not cite the recording, so it stays in use.
    expect(await visitRecordOutlivedSource(x.database, 'visit_question', x.question.id)).toBe(
      false,
    );
  } finally {
    x.close();
  }
});

test.each([false, true])(
  'an AI answer that the person edited stays without its transcript (document deleted first: %s)',
  async (documentFirst) => {
    const x = await listWithAnswers();
    try {
      const automatic = await x.saveAutomatic();
      const second = await x.official.edit({
        id: automatic.id,
        expectedRevision: 1,
        answer: '초안',
      });
      const edited = await x.official.edit({ id: second.id, expectedRevision: 2, answer });
      if (documentFirst) await x.records.sourceRecords.delete(documentId);
      expect(await answers(x)).toEqual([edited]);

      await x.records.sourceRecords.delete(x.recordingId);

      const silent = {
        questionId: x.question.id,
        status: 'indeterminate',
        questionEvidence: [],
        answers: [],
      };
      const stripped = (record: typeof edited) => ({
        ...record,
        automaticSource: { ...record.automaticSource, result: silent },
      });
      expect(await answers(x)).toEqual([stripped(edited)]);
      expect(await x.official.history(edited.id)).toEqual(
        [automatic, second, edited].map(stripped),
      );
      const again = await x.official.edit({ id: edited.id, expectedRevision: 3, answer: null });
      expect(again).toEqual({ ...stripped(edited), answer: null, revision: 4 });
      // The quotations cannot return through an update.
      await expect(
        x.database.execute(
          `UPDATE visit_question_records SET payload_json = json_set(payload_json, '$.automaticSource.result', json(?)) WHERE id = ?`,
          [JSON.stringify(edited.automaticSource!.result), edited.id],
        ),
      ).rejects.toThrow('Deleted evidence cannot be reinserted.');
    } finally {
      x.close();
    }
  },
);

test('a new recording analysis leaves a kept question out, and an earlier one stays readable', async () => {
  const x = await listWithAnswers();
  try {
    await x.saveAutomatic();
    await x.records.sourceRecords.delete(documentId);
    expect(await readCurrentRecapResult(x.database, x.recordingId)).toEqual(x.result);
    expect((await loadCurrentRecapInput(x.database, x.recordingId))?.questions).toEqual([]);
    // An analysis that was running when the document went cannot be saved.
    await expect(cacheRecapResult(x.database, x.result)).rejects.toThrow(
      'The Recap source snapshot changed.',
    );
  } finally {
    x.close();
  }
});
