import { commitHealthKitChanges } from '../../../healthkit/commitHealthKitChanges';
import {
  visitHealthFixture,
  periodWindow,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { restoreVisitQuestionHealthContext } from '../savedVisitQuestionHealthContext';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';

async function fixture() {
  const f = await visitHealthFixture();
  const registry = new LocalEvidenceReferenceRegistry();
  const load = (readHealthContext: HealthContextReader = f.read) =>
    loadSavedVisitQuestionState({
      appointmentId: f.prepared.appointment.id,
      records: f.records,
      sourceReader: createLocalHealthEvidenceRepository(f.database),
      registry,
      readHealthContext,
    });
  const question = {
    ...f.question,
    questionText: '기간 평균 심박수 72회/분을 다음 진료에서 어떻게 확인할까요?',
  };
  await f.save({ questions: [question] });
  return { ...f, load, registry, question };
}

test.each(['addition', 'update'] as const)(
  'shows reviewed question text after a health %s without reading the period; the changed citation cannot be reused, the kept question can be saved',
  async change => {
    const f = await fixture();
    try {
      const row = (await f.records.list('visit_question'))[0]!;
      await f.records.put('health_observation', {
        ...f.observation,
        ...(change === 'addition'
          ? { id: 'new-period-sample', effectiveAt: '2026-10-02T01:00:00Z' }
          : {}),
        value: { kind: 'quantity', amount: 81, unit: 'count/min' },
      });
      const read = jest.fn(f.read);
      const restored = await f.load(read);
      expect(restored.status).toBe('ready');
      if (restored.status !== 'ready')
        throw new Error('The reviewed question was hidden.');
      expect(restored.questions[0]?.questionText).toBe(f.question.questionText);
      // Display reads no period and makes no changed-record claim.
      expect(read).not.toHaveBeenCalled();
      expect(restored.restorationNotice).not.toContain('바뀌');
      const citation = restored.questions[0]!.citations[0]!;
      expect(
        await f.registry.readSource(citation, new AbortController().signal),
      ).toEqual({ status: 'changed' });
      expect(
        await f.registry.revalidateEvidence(
          [citation],
          new AbortController().signal,
        ),
      ).toBe(false);
      // Displaying history never relaxes the strict original-version path used for fresh evidence.
      await expect(
        restoreVisitQuestionHealthContext(
          row.healthContextSources![0]!,
          f.read,
          new LocalEvidenceReferenceRegistry(),
        ),
      ).rejects.toThrow('health-period');
      // Saving the list again checks no record of a question that is kept.
      await expect(
        saveVisitQuestionRoute(
          {
            appointment: f.prepared.appointment,
            questions: restored.questions,
            caveats: [],
            expectedSavedQuestions: [],
            resolveSource: reference => f.registry.resolve(reference),
          },
          async () => ({
            prepareUpcomingVisitQuestionContext: async () => ({
              ...f.prepared,
              saveReviewedQuestions: questions => f.save({ questions }),
            }),
          }),
        ),
      ).resolves.toMatchObject({ questions: [{ identity: { id: row.id } }] });
      expect(await f.records.list('visit_question')).toEqual([row]);
    } finally {
      f.close();
    }
  },
);

test('retains a working current citation when another question period changes', async () => {
  const f = await fixture();
  try {
    const step = {
      ...healthObservation(
        'activity-sample',
        'step_count',
        '2026-10-01T01:00:00Z',
      ),
      value: { kind: 'quantity' as const, amount: 1200, unit: 'count' },
    };
    await f.records.put('health_observation', step);
    const scope = {
      kind: 'health_context_period' as const,
      version: 1 as const,
      topic: 'activity' as const,
      window: periodWindow,
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const alias = registerHealthContextEvidence({
      registry,
      read: f.read,
      scope,
      report: await f.read(periodWindow, ['activity']),
    });
    const activity = await f.prepared.reloadPersonalEvidence(
      registry.resolve(alias)!,
    );
    if (!activity) throw new Error('Activity period was not captured.');
    const activityQuestion = {
      ...f.question,
      identity: { id: 'synthetic-health-activity' },
      questionText: '걸음 수를 다음 진료에서 어떻게 참고할까요?',
      citations: [activity],
    };
    await f.save({ questions: [f.question, activityQuestion] });
    await f.records.put('health_observation', {
      ...step,
      value: { ...step.value, amount: 1400 },
    });
    const restored = await f.load();
    expect(restored.status).toBe('ready');
    if (restored.status !== 'ready')
      throw new Error('The reviewed list was hidden.');
    expect(restored.questions).toHaveLength(2);
    expect(
      await f.registry.revalidateEvidence(
        restored.questions[0]!.citations,
        new AbortController().signal,
      ),
    ).toBe(true);
    expect(
      await f.registry.revalidateEvidence(
        restored.questions[1]!.citations,
        new AbortController().signal,
      ),
    ).toBe(false);
  } finally {
    f.close();
  }
});

// #3142: a row that only falls inside the saved period is not a direct
// source. Deleting it keeps the saved question row and shows it as saved.
test('keeps and shows a saved question after a health row inside its period is deleted', async () => {
  const f = await fixture();
  try {
    await commitHealthKitChanges(f.records, async writer =>
      Number(await writer.delete('health_observation', f.observation.id)),
    );
    expect(await f.records.list('visit_question')).toHaveLength(1);
    const restored = await f.load();
    expect(restored).toMatchObject({ status: 'ready' });
    if (restored.status !== 'ready') throw new Error('hidden');
    expect(restored.questions[0]?.questionText).toBe(f.question.questionText);
  } finally {
    f.close();
  }
});

test('keeps and shows a saved question when a row inside its period is deleted while it loads', async () => {
  const f = await fixture();
  try {
    const list = f.records.list.bind(f.records);
    const race = jest
      .spyOn(f.records, 'list')
      .mockImplementation(async kind => {
        const rows = await list(kind);
        if (kind === 'visit_question')
          await commitHealthKitChanges(f.records, async writer =>
            Number(await writer.delete('health_observation', f.observation.id)),
          );
        return rows;
      });
    // #3142: the in-period row is not a direct source; the saved row stays
    // and is shown as saved.
    expect(await f.load()).toMatchObject({ status: 'ready' });
    race.mockRestore();
    expect(await f.records.list('visit_question')).toHaveLength(1);
  } finally {
    f.close();
  }
});

test.each(['failing', 'missing', 'never settling'] as const)(
  'shows the saved list when the period reader is %s; only opening the citation reports it',
  async kind => {
    const f = await fixture();
    try {
      const read = jest.fn<
        ReturnType<HealthContextReader>,
        Parameters<HealthContextReader>
      >(() =>
        kind === 'never settling'
          ? new Promise(() => {})
          : Promise.reject(new Error('Synthetic temporary read failure.')),
      );
      const result = await loadSavedVisitQuestionState({
        appointmentId: f.prepared.appointment.id,
        records: f.records,
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        registry: f.registry,
        ...(kind === 'missing' ? {} : { readHealthContext: read }),
      });
      expect(result.status).toBe('ready');
      expect(result.questions.map(q => q.questionText)).toEqual([
        f.question.questionText,
      ]);
      expect(read).not.toHaveBeenCalled();
      if (kind === 'never settling') return;
      const citation = result.questions[0]!.citations[0]!;
      expect(
        (await f.registry.readSource(citation, new AbortController().signal))
          .status,
      ).toBe('unavailable');
      expect(
        await f.registry.revalidateEvidence(
          [citation],
          new AbortController().signal,
        ),
      ).toBe(false);
    } finally {
      f.close();
    }
  },
);
