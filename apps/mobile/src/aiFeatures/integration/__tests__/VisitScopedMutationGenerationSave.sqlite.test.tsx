import { prepareUnrelatedReportWrites } from '../testSupport/unrelatedReportWrites';
import { t } from '../../../i18n';
import '../testSupport/mockVisitSaveOwners';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { Platform } from 'react-native';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { putHeartRate } from '../testSupport/visitQuestionSaveRecords';

const setExecution = mockNativeModulePerTest('ConversationExecutionModule');
const outside = 'synthetic-visit-outside-period';
beforeEach(() => {
  Object.assign(Platform, { OS: 'ios' });
  setExecution({
    protectedDataAvailable: async () => true,
    addListener() {},
    removeListeners() {},
  });
});
test.each(['At a Glance', 'Conversation', 'question screen'] as const)(
  '%s: actual outside period deletion after model evidence and before final answer preserves selected saved Visit question',
  async surface => {
    let mutations = 0;
    const result = await saveGeneratedVisitQuestions({
      surface,
      model: 'on-device',
      earlier: 1,
      cites: [[2]],
      texts: ['심박수 기록은 다음 진료에서 어떻게 확인할까요?'],
      async beforeCreate(f) {
        await putHeartRate(f, outside, 73, '2026-09-01T01:00:00Z');
      },
      async scopedMutation(f) {
        expect(
          (
            await f.database.execute(
              'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
            )
          ).rows[0]?.n,
        ).toBe(0);
        expect(
          await f.records.get('health_observation', outside),
        ).not.toBeNull();
        await f.records.delete('health_observation', outside);
        expect(await f.records.get('health_observation', outside)).toBeNull();
        mutations++;
      },
    });
    expect(mutations).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.healthContextSources).toHaveLength(1);
    expect(result.rows[0]?.healthContextSources?.[0]?.scope.topic).toBe(
      'measurements',
    );
    expect(result.restored.status).toBe('ready');
    if (result.restored.status === 'ready') {
      expect(result.restored.questions).toHaveLength(1);
      expect(result.restored.questions[0]?.questionText).toBe(
        '심박수 기록은 다음 진료에서 어떻게 확인할까요?',
      );
      expect(result.restored.questions[0]?.citations).toHaveLength(1);
    }
  },
);

const visitModes = [
  'outside-edit',
  'outside-delete',
  'other-turn',
  'saved-memory',
  'inside-edit',
  'inside-delete',
  'inside-add',
  'inside-aba',
  'unknown-schema',
] as const;
test.each(
  (['on-device', 'account'] as const).flatMap(model =>
    visitModes.map(mode => [model, mode] as const),
  ),
)(
  'real Visit generation and selected save through the same source owner (%s, %s)',
  async (model, mode) => {
    const failed = mode.startsWith('inside') || mode === 'unknown-schema';
    let mutations = 0;
    let unrelated: Awaited<ReturnType<typeof prepareUnrelatedReportWrites>>;
    const result = await saveGeneratedVisitQuestions({
      surface: 'At a Glance',
      model,
      earlier: 1,
      cites: [[2]],
      texts: ['심박수 기록은 다음 진료에서 어떻게 확인할까요?'],
      ...(failed ? { expectGenerationFailure: true as const } : {}),
      async beforeCreate(f) {
        await putHeartRate(f, outside, 73, '2026-09-01T01:00:00Z');
        unrelated = await prepareUnrelatedReportWrites(f.database);
      },
      async scopedMutation(f) {
        expect(
          (
            await f.database.execute(
              'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
            )
          ).rows[0]?.n,
        ).toBe(0);
        const actual = (await f.records.get(
          'health_observation',
          'heart-rate',
        ))!;
        if (mode === 'outside-edit')
          await putHeartRate(f, outside, 79, '2026-09-01T01:00:00Z');
        if (mode === 'outside-delete')
          await f.records.delete('health_observation', outside);
        if (mode === 'other-turn') await unrelated.turn();
        if (mode === 'saved-memory') await unrelated.memory();
        if (mode === 'inside-edit' || mode === 'inside-aba')
          await f.records.put('health_observation', {
            ...actual,
            value: { kind: 'quantity', amount: 94, unit: 'count/min' },
          });
        if (mode === 'inside-aba')
          await f.records.put('health_observation', actual);
        if (mode === 'inside-delete')
          await f.records.delete('health_observation', actual.id);
        if (mode === 'inside-add')
          await putHeartRate(f, 'new-inside', 72, actual.effectiveAt);
        if (mode === 'unknown-schema')
          await f.database.execute(
            'CREATE TABLE synthetic_unknown_scope (id TEXT)',
          );
        mutations++;
      },
    });
    expect(mutations).toBe(1);
    if (failed) {
      expect(result.rows).toHaveLength(0);
      expect(result.generation).toMatchObject({
        status: 'failure',
        ...(mode.startsWith('inside') ? { kind: 'stale_evidence' } : {}),
      });
      if (mode.startsWith('inside'))
        expect(result.errors).toContain(
          t('ragConversation.failureStaleEvidence'),
        );
    } else {
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]?.healthContextSources).toHaveLength(1);
      expect(result.restored).toMatchObject({
        status: 'ready',
        questions: [
          expect.objectContaining({
            questionText: '심박수 기록은 다음 진료에서 어떻게 확인할까요?',
          }),
        ],
      });
    }
  },
);
