import {
  consent,
  sourceId,
  sqliteReviewFixture,
} from '../testSupport/sqliteReview';

const { controllerFor, repository, rows, reopen } = sqliteReviewFixture();

test('a review opened again after a correction uses neither the earlier sentence nor a model', async () => {
  const first = controllerFor();
  await first.controller.start(consent);
  const pending = first.controller.state.pending!;
  expect(JSON.stringify(pending.candidates)).toContain('합성약');
  first.controller.dispose();
  const [segment] = await repository().transcripts.listForRecording(sourceId);
  await repository().transcripts.correct(
    segment!.id,
    '수정한 전사',
    '2035-01-03T00:00:00Z',
  );
  reopen();
  const second = controllerFor(false, false);
  await second.controller.restore();
  // The stored review is still there and is refused, because its sentence is not the current one.
  expect(second.controller.state.status).toBe('unavailable');
  expect(second.controller.state.pending).toBeUndefined();
  expect(second.controller.state.candidates).toEqual([]);
  expect(second.synthetic.calls()).toBe(0);
  const { signal } = new AbortController();
  expect(
    await second.service.decide(
      sourceId,
      {
        pending,
        decision: 'approve',
        candidates: pending.candidates,
        reviewerId: 'local-user',
        reviewedAt: new Date().toISOString(),
      },
      signal,
    ),
  ).toEqual({ status: 'unavailable' });
  expect(await rows()).toHaveLength(0);
  // A new review reads the corrected sentence only.
  const third = controllerFor();
  const generate = jest.spyOn(third.synthetic.model.provider, 'generate');
  await third.controller.start(consent);
  const sent = JSON.stringify(generate.mock.calls.map(([request]) => request));
  expect(sent).toContain('수정한 전사');
  expect(sent).not.toContain(segment!.text.slice(0, 16));
});
