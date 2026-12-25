import '../../../../test-support/mocks/localE5Backend';
import '../../../../test-support/mocks/ownedRepositories';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  periodRecords,
  runPatternWithLookup,
} from '../testSupport/healthPatternPeriodRun';
import { pastHistorySearchFixture } from '../testSupport/pastHistorySearchFixture';
import { materialConceptWord } from '../materialWords';

let store: Awaited<ReturnType<typeof pastHistorySearchFixture>>;
let save: ReturnType<typeof periodRecords>;
beforeEach(async () => {
  store = await pastHistorySearchFixture();
  save = periodRecords(store);
});
afterEach(() => store.close());

const undatedGap = 'undated_entries_not_in_requested_period';
const timeZone = 'Asia/Seoul';
const window = {
  fromInclusive: '2034-12-31T15:00:00Z',
  toExclusive: '2035-01-28T15:00:00Z',
  timeZone,
};
const query = '합성 heart_rate';

describe.each([
  ['an on-device model', false],
  ['an external AI', true],
])('%s', (_model, external) => {
  test('gets the entry of the period with the other records, by its date', async () => {
    await save.pulse('pulse', '2035-01-05T01:00:00Z');
    await save.symptom('합성 두통', '2035-01-06T01:00:00Z');
    await save.history('합성 수술', '2035-01-10');
    await save.history('합성 천식');
    await save.history('합성 골절', '2034-06-01');
    const run = await runPatternWithLookup({ query, external, window });

    expect(run.outcome.status).toBe('ready');
    expect(run.requests).toHaveLength(2);
    for (const word of [
      materialConceptWord('heart_rate'),
      '합성 두통',
      '합성 수술',
    ])
      expect(run.lookup).toContain(word);
    // Only the fact that undated entries exist is sent.
    const sent = JSON.stringify(run.requests);
    expect(run.gaps).toEqual([undatedGap]);
    expect(run.lookup).toContain(undatedGap);
    expect(sent).not.toContain('합성 천식');
    expect(sent).not.toContain('합성 골절');

    const entry = run.items.find(item => item.content.includes('합성 수술'))!;
    expect(entry).toMatchObject({
      effectiveTime: null,
      effectiveDate: '2035-01-10',
    });
    expect(run.lookup).toContain('2035-01-10');
    // Every mention of the day stands alone: no time of day follows it.
    expect(sent).not.toMatch(/2035-01-10[T ]?\d/u);
    // The checks on this device use the days and the time zone of the period.
    expect(sent).not.toContain(timeZone);
    expect(sent).not.toContain('localDays');
    // Neither the entry nor the gap becomes part of what the person sees.
    const shown = JSON.stringify(run.outcome);
    expect(shown).not.toContain('합성 수술');
    expect(shown).not.toContain(undatedGap);
  });

  test('is not told about undated entries that do not match the search', async () => {
    await save.pulse('pulse', '2035-01-05T01:00:00Z');
    await save.history('무관한 이력');
    const run = await runPatternWithLookup({
      query: 'heart_rate',
      external,
      window,
    });
    expect(run.outcome.status).toBe('ready');
    expect(run.gaps).toEqual([]);
    expect(run.items).toHaveLength(1);
  });

  test('is told that a document without an exam date was left out', async () => {
    await save.document('합성-검진.pdf');
    const run = await runPatternWithLookup({
      query: '검진',
      tool: appDataReads.documents,
      external,
      window,
    });
    expect(run.outcome.status).toBe('ready');
    expect(run.items).toEqual([]);
    expect(run.gaps).toEqual([
      '검사일이 확인되지 않은 의료 문서는 기간 안인지 알 수 없어 반영하지 않았어요.',
    ]);
    expect(run.lookup).not.toContain('합성-검진.pdf');
  });
});

test('an external AI gets nothing without agreement for health records', async () => {
  await save.pulse('pulse', '2035-01-05T01:00:00Z');
  await save.history('합성 수술', '2035-01-10');
  const run = await runPatternWithLookup({
    query,
    external: true,
    denied: true,
    window,
  });
  expect(run.requests).toEqual([]);
  expect(run.items).toEqual([]);
});

test.each([
  ['outside the period', '2034-06-0'],
  ['without a date', undefined],
])('eight entries %s take no place from three symptoms', async (_, date) => {
  for (let day = 1; day < 9; day++)
    await save.history(`합성 이력 ${day}`, date && date + day);
  const symptoms = ['합성 두통', '합성 기침', '합성 피로'];
  for (const [index, symptom] of symptoms.entries())
    await save.symptom(symptom, `2035-01-0${index + 2}T01:00:00Z`);
  const run = await runPatternWithLookup({ query: '합성', window });
  expect(symptoms.filter(symptom => run.lookup.includes(symptom))).toEqual(
    symptoms,
  );
  expect(run.lookup).not.toContain('합성 이력');
  expect(run.gaps).toEqual(date ? [] : [undatedGap]);
});
