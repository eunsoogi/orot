import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { HealthContextChangedError } from '../../../healthEvidence/healthContext/healthContextChangedError';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { generateInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitGeneration';

/** #3150 regressions: showing saved Visit Questions revalidates nothing, so
 * no period read, commit overlap or unrelated change can turn a saved list
 * into an error. Synthetic data only; no model is called. */
async function fixture() {
  const f = await visitHealthFixture();
  const registry = new LocalEvidenceReferenceRegistry();
  const reads = jest.fn<
    ReturnType<HealthContextReader>,
    Parameters<HealthContextReader>
  >();
  const load = (readHealthContext: HealthContextReader = f.read) => {
    reads.mockImplementation(readHealthContext as never);
    return loadSavedVisitQuestionState({
      appointmentId: f.prepared.appointment.id,
      records: f.records,
      sourceReader: createLocalHealthEvidenceRepository(f.database),
      registry,
      readHealthContext: reads,
    });
  };
  await f.save({ questions: [f.question] });
  return { ...f, load, reads };
}

const expectSaved = async (
  f: Awaited<ReturnType<typeof fixture>>,
  result: Awaited<ReturnType<typeof loadSavedVisitQuestionState>>,
) => {
  expect(result.status).toBe('ready');
  expect(result.questions.map(q => q.questionText)).toEqual([
    f.question.questionText,
  ]);
  expect(await f.records.list('visit_question')).toHaveLength(1);
  // Display revalidates nothing: no period is read.
  expect(f.reads).not.toHaveBeenCalled();
};

const busy: HealthContextReader = async () => {
  throw new HealthContextChangedError('synthetic concurrent commit');
};

test('(1) health commits overlapping every period read do not fail the saved list', async () => {
  const f = await fixture();
  try {
    await expectSaved(f, await f.load(busy));
  } finally {
    f.close();
  }
});

test('(2) one other reader failure still shows the saved list', async () => {
  const f = await fixture();
  try {
    let failed = false;
    const once: HealthContextReader = async (...args) => {
      if (failed) return f.read(...args);
      failed = true;
      throw new Error('Synthetic reader failure.');
    };
    await expectSaved(f, await f.load(once));
  } finally {
    f.close();
  }
});

test('(3) a deletion naming no rows during the read shows the saved list as saved', async () => {
  const f = await fixture();
  try {
    const list = f.records.list.bind(f.records);
    const during = jest
      .spyOn(f.records, 'list')
      .mockImplementation(async kind => {
        const rows = await list(kind);
        if (kind === 'visit_question') notifyLocalSourceDeleted('local');
        return rows;
      });
    const result = await f.load();
    during.mockRestore();
    await expectSaved(f, result);
  } finally {
    f.close();
  }
});

test('(4) an unrelated deletion plus an in-period edit shows the saved question', async () => {
  const f = await fixture();
  try {
    const outside = healthObservation(
      'outside-period',
      'heart_rate',
      '2025-10-01T00:00:00Z',
    );
    await f.records.put('health_observation', outside);
    await f.records.delete('health_observation', outside.id);
    await f.records.put('health_observation', {
      ...f.observation,
      value: { kind: 'quantity', amount: 81, unit: 'count/min' },
    });
    await expectSaved(f, await f.load());
  } finally {
    f.close();
  }
});

test('(5) generation with a saved set reaches the (mocked) model while periods are busy', async () => {
  const f = await fixture();
  try {
    const generate = jest.fn(async () => ({ status: 'cancelled' as const }));
    const outcome = await generateInlineVisitReview({
      ownerKey: 'synthetic-owner',
      appointmentId: f.prepared.appointment.id,
      loadSaved: () => f.load(busy),
      generate,
      isCurrentOwner: () => true,
      signal: new AbortController().signal,
    });
    expect(outcome).not.toMatchObject({ status: 'saved_unavailable' });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(f.reads).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
