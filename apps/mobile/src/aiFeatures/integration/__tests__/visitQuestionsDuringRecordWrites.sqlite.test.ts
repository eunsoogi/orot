import '../testSupport/mockVisitSaveOwners';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { Platform } from 'react-native';
import { recordWritesDuringRun } from '../testSupport/recordWritesDuringRun';
import { putHeartRate } from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';

const setExecution = mockNativeModulePerTest('ConversationExecutionModule');
const question = '심박수 기록은 다음 진료에서 어떻게 확인할까요?';
beforeEach(() => {
  Object.assign(Platform, { OS: 'ios' });
  setExecution({
    protectedDataAvailable: async () => true,
    addListener() {},
    removeListeners() {},
  });
});

test.each(
  (['on-device', 'account'] as const).flatMap(model =>
    [150, 300, 600].map(every => [model, every] as const),
  ),
)(
  'Visit questions are shown and saved while records are written: %s, every %s statements',
  async (model, every) => {
    let writes: ReturnType<typeof recordWritesDuringRun> | undefined;
    let count = 0;
    const result = await saveGeneratedVisitQuestions({
      surface: 'At a Glance',
      model,
      earlier: 1,
      cites: [[2]],
      texts: [question],
      async beforeCreate(f) {
        const cited = (await f.records.get(
          'health_observation',
          'heart-rate',
        ))!;
        writes = recordWritesDuringRun(f.database, every, next =>
          // The record that the question cites, then one outside its period.
          next % 2
            ? putHeartRate(
                f,
                'outside',
                60 + (next % 30),
                '2026-09-01T01:00:00Z',
              )
            : f.records.put('health_observation', {
                ...cited,
                value: {
                  kind: 'quantity',
                  amount: 72 + (next % 30),
                  unit: 'count/min',
                },
              }),
        );
      },
      async beforeSave() {
        count = await writes!.stop();
      },
    });
    expect(count).toBeGreaterThan(0);
    expect(result.rows).toHaveLength(1);
    expect(result.restored).toMatchObject({
      status: 'ready',
      questions: [expect.objectContaining({ questionText: question })],
    });
  },
);
