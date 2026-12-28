import '../testSupport/remoteConversationKeychain';
import { AppState } from 'react-native';
import { readHealthContextReport } from '../../../healthEvidence/healthContext/reader';
import type { TypedHeartRateCategory } from '../../../healthEvidence/typedHeartRateEvidence';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import { turnAt, turnText } from '../../../storage/testSupport/closedAnswers';
import { normalizeMeasurementConcept } from '../../../storage/measurementPeriodTopic';
import {
  liveMeasurementPeriodSource,
  makeMeasurementObservation as makeObs,
  measurementKindCases as kindCases,
  measurementPeriodWindow as periodWindow,
} from '../../../storage/testSupport/measurementPeriodFixture';
import { captureEvidenceSources } from '../captureEvidenceSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import {
  conversationAnswer,
  conversationServices,
  selectableModels,
  selectSyntheticModel,
  turnsIn,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';

type Fixture = Awaited<ReturnType<typeof setup>>;

async function saveCapturedTurn(
  f: Fixture,
  id: string,
  minute: number,
  typedHeartRateCategory?: TypedHeartRateCategory,
) {
  const scope = {
    kind: 'health_context_period' as const,
    version: 1 as const,
    topic: 'measurements' as const,
    window: typedHeartRateCategory
      ? { ...periodWindow, typedHeartRateCategory }
      : periodWindow,
  };
  const read: Parameters<typeof registerHealthContextEvidence>[0]['read'] = (
    window,
    topics,
  ) => readHealthContextReport(f.db, window, topics);
  const report = await read(scope.window, [scope.topic]);
  const registry = new LocalEvidenceReferenceRegistry();
  const item = registerHealthContextEvidence({ registry, read, scope, report });
  const { sources } = await captureEvidenceSources(
    [item],
    registry,
    new AbortController().signal,
  );
  await f.save(id, {
    createdAt: turnAt(minute),
    ...turnText(id),
    sources,
    citations: sources.map(source => source.reference),
  });
}

async function sendFollowUp(
  f: Fixture,
  model: SelectableModel,
  shownIds: readonly string[],
) {
  const synth = await selectSyntheticModel(model, () => conversationAnswer);
  try {
    const observer: RagConversationObserver = {
      inputOrigin: 'composer',
      suppressContextualOpening: true,
      retentionSession: { id: 'selected', version: 0 },
      retainedHistory: shownIds.map(id => ({
        id,
        question: turnText(id).question,
      })),
    };
    const outcome = await conversationServices(f as never).sendRagMessage(
      '다음 질문입니다.',
      [],
      new AbortController().signal,
      observer,
    );
    expect(outcome.status).toBe('answer');
    return synth.bodies.join('\n');
  } finally {
    synth.restore();
    jest.restoreAllMocks();
  }
}

describe('per-kind measurement invalidation in model requests', () => {
  test.each(['edited', 'deleted'] as const)(
    'resting heart rate %s keeps body-mass answer across all six models and preserves display',
    async change => {
      for (const model of selectableModels) {
        const f = await setup();
        try {
          await f.db.execute('DELETE FROM health_observations');
          const rhr = kindCases[2]!.target;
          await f.repository.put('health_observation', kindCases[2]!.other);
          await f.repository.put('health_observation', rhr);
          await saveCapturedTurn(f, 'mass-turn', 1);
          await saveCapturedTurn(f, 'rhr-turn', 2, 'resting_heart_rate');
          const before = await f.storage.readSessionPresentationMany(
            'selected',
            0,
            ['mass-turn', 'rhr-turn'],
          );
          if (change === 'edited')
            await f.repository.put('health_observation', {
              ...rhr,
              value: { kind: 'quantity', amount: 64, unit: 'count/min' },
            });
          else await f.repository.delete('health_observation', rhr.id);
          const sent = await sendFollowUp(f, model, ['mass-turn', 'rhr-turn']);
          expect(turnsIn(sent, ['mass-turn', 'rhr-turn'])).toEqual([
            'mass-turn',
          ]);
          AppState.currentState = 'background';
          AppState.currentState = 'active';
          expect(
            await f.storage.readSessionPresentationMany('selected', 0, [
              'mass-turn',
              'rhr-turn',
            ]),
          ).toEqual(before);
        } finally {
          f.close();
        }
      }
    },
  );

  test.each(kindCases)(
    'changing $label closes only the answer that used it',
    async ({ target, other, typedCategory, editedAmount }) => {
      for (const change of ['edited', 'deleted'] as const) {
        const f = await setup();
        try {
          await f.db.execute('DELETE FROM health_observations');
          await f.repository.put('health_observation', other);
          await saveCapturedTurn(f, 'other-turn', 1);
          await f.repository.put('health_observation', target);
          if (typedCategory) {
            await saveCapturedTurn(f, 'target-turn', 2, typedCategory);
          } else {
            const targetSource = await liveMeasurementPeriodSource(f, [
              normalizeMeasurementConcept(target.concept),
            ]);
            await f.save('target-turn', {
              createdAt: turnAt(2),
              ...turnText('target-turn'),
              sources: [targetSource],
              citations: [targetSource.reference],
            });
          }
          if (change === 'edited')
            await f.repository.put('health_observation', {
              ...target,
              value: { ...target.value, amount: editedAmount },
            });
          else await f.repository.delete('health_observation', target.id);
          const sent = await sendFollowUp(f, selectableModels[0]!, [
            'other-turn',
            'target-turn',
          ]);
          expect(turnsIn(sent, ['other-turn', 'target-turn'])).toEqual([
            'other-turn',
          ]);
        } finally {
          f.close();
        }
      }
    },
  );

  test('overlapping workout_duration edit closes heart_rate answer without closing body_mass answer', async () => {
    const f = await setup();
    try {
      await f.db.execute('DELETE FROM health_observations');
      await f.repository.put('health_observation', kindCases[0]!.other);
      await saveCapturedTurn(f, 'mass-turn', 1);
      const workout = makeObs(
        'wk-1',
        'workout_duration',
        30,
        'min',
        'healthkit',
        '2026-10-03T12:30:00.000Z',
      );
      await f.repository.put('health_observation', kindCases[0]!.target);
      await f.repository.put('health_observation', workout);
      const hrSource = await liveMeasurementPeriodSource(f, ['heart_rate']);
      await f.save('hr-turn', {
        createdAt: turnAt(2),
        ...turnText('hr-turn'),
        sources: [hrSource],
        citations: [hrSource.reference],
      });
      await f.repository.put('health_observation', {
        ...workout,
        value: { kind: 'quantity', amount: 45, unit: 'min' },
      });
      const sent = await sendFollowUp(f, selectableModels[0]!, [
        'mass-turn',
        'hr-turn',
      ]);
      expect(turnsIn(sent, ['mass-turn', 'hr-turn'])).toEqual(['mass-turn']);
    } finally {
      f.close();
    }
  });
});
