import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  healthPatternLocalDays,
  healthPatternTimeRange,
} from '../healthPatternSharedTools';
import { localData, memoryRecord } from '../testSupport/featureServiceFixtures';
import { suggestionFixture } from '../testSupport/healthPatternSuggestionFixture';
import {
  modelReply,
  modelToolCall,
  wireToolNames,
} from '../testSupport/healthPatternToolsFixture';

test('the suggestion step uses a shared read in the selected period and still rejects an ineligible plan', async () => {
  // The second entry is dated after the selected period.
  const f = suggestionFixture(
    localData([memoryRecord(1), memoryRecord(40)]).data,
  );
  const plans = await f.recommend();
  expect(f.generate).toHaveBeenCalledTimes(2);
  expect(wireToolNames(f.generate.mock.calls[0]?.[0])).toEqual(
    f.observed.built[0],
  );
  expect(wireToolNames(f.generate.mock.calls[0]?.[0])).toContain(
    appDataReads.memory,
  );
  // The shared memory read returned the synthetic entry from this period.
  expect(f.observed.returned).toEqual([1]);
  expect(f.observed.scopes).not.toHaveLength(0);
  for (const scope of f.observed.scopes) {
    expect(scope.timeRange).toEqual(healthPatternTimeRange(f.window));
    expect(scope.localDays).toEqual(healthPatternLocalDays(f.window));
  }
  // The days serve only the checks on this device.
  expect(JSON.stringify(f.generate.mock.calls)).not.toContain('localDays');
  expect(plans.map(plan => plan.id).sort()).toEqual(
    [f.novel.id, f.eligible.id].sort(),
  );
  expect(plans.map(plan => plan.id)).not.toContain(f.ineligible.id);
});

test('recommendations do not stop after three model calls or request an artificial 384 token maximum', async () => {
  const local = localData([memoryRecord(1)]);
  const fixture = suggestionFixture(local.data);
  fixture.generate.mockReset();
  for (let index = 0; index < 4; index++)
    fixture.generate.mockImplementationOnce(async () => {
      // Every read finds one more note.
      local.replaceMemoryRecords(
        Array.from({ length: index + 1 }, (_, note) => memoryRecord(note + 1)),
      );
      return modelToolCall(
        appDataReads.memory,
        '기억 ' + index,
        'suggest-read-' + index,
      );
    });
  fixture.generate.mockResolvedValueOnce(
    modelReply({
      type: 'result',
      value: {
        plans: [
          {
            exposure: fixture.novel.exposure,
            outcome: fixture.novel.outcome,
            alignment: fixture.novel.alignment,
            group: fixture.novel.group,
          },
        ],
      },
      citations: [],
    }),
  );
  const result = await fixture.recommend();
  expect(fixture.generate).toHaveBeenCalledTimes(5);
  expect(
    fixture.generate.mock.calls.every(
      ([request]) => request.maxOutputTokens !== 384,
    ),
  ).toBe(true);
  expect(result.map(plan => plan.id)).toContain(fixture.novel.id);
});

test.each([
  ['the same empty search', [], () => '기억'],
  [
    'an empty search with other words each time',
    [],
    (n: number) => `기억 ${n}`,
  ],
  ['a search that returns the same note', [memoryRecord(1)], () => '기억 내용'],
  [
    'another search that returns the same note each time',
    [memoryRecord(1)],
    (n: number) => `기억 ${n}`,
  ],
])('suggestions stop reading after %s', async (_name, records, query) => {
  const f = suggestionFixture(localData([...records]).data);
  let calls = 0;
  f.generate.mockReset().mockImplementation(async request =>
    // This model would ask 100 times. Only the shared progress rule ends it.
    ++calls < 100 && request.tools?.length
      ? modelToolCall(appDataReads.memory, query(calls), `read-${calls}`)
      : modelReply({
          type: 'result',
          value: {
            plans: [
              {
                exposure: f.novel.exposure,
                outcome: f.novel.outcome,
                alignment: f.novel.alignment,
                group: f.novel.group,
              },
            ],
          },
          citations: [],
        }),
  );
  const plans = await f.recommend();
  expect(f.observed.returned).toHaveLength(2);
  expect(calls).toBe(3);
  expect(plans.map(plan => plan.id)).toContain(f.novel.id);
});
