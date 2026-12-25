import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/unlockedDevice';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { presentEvidenceSource } from '../../aiFeatures/integration/evidenceSourcePresentation';
import { appDataReads } from '../../conversationTools/appDataReads';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { readableHealthEvidence } from '../../aiFeatures/integration/healthEvidenceDisplay';
import { materialConversationService } from '../testSupport/expectMaterialArchive';
import {
  derivedHeartRate,
  healthRecordPicker,
  type HealthRecordPickerFixture,
} from '../testSupport/healthRecordPickerHarness';

const mockProtection = jest.fn<Promise<boolean>, []>();
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
    undefined,
    true,
  ),
);

const at = '2026-09-12T03:04:05.000Z';
const resting = derivedHeartRate('restingHeartRate', 57, at);
const walking = derivedHeartRate('walkingHeartRateAverage', 93, at);
const ordinary = {
  ...healthObservation('ordinary-rate', 'heart_rate', at),
  value: { kind: 'quantity' as const, amount: 71, unit: 'count/min' },
};
const choice = (id: string) => 'health-record-choice-health_observation:' + id;
let alert: jest.SpyInstance;
let fixture: HealthRecordPickerFixture;
beforeEach(async () => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  fixture = await healthRecordPicker(
    [resting, walking, ordinary],
    mockProtection,
  );
});
afterEach(async () => {
  await fixture.dispose();
  alert.mockRestore();
});

async function attachBoth() {
  await fixture.open();
  for (const [category, name, record] of [
    ['resting_heart_rate', '안정 시 심박수', resting],
    ['walking_heart_rate_average', '걷기 평균 심박수', walking],
  ] as const) {
    const filter = screen.getByRole('button', { name });
    expect(filter).toHaveProp('testID', 'health-record-filter-' + category);
    await fireEvent.press(filter);
    const row = await screen.findByTestId(choice(record.id));
    expect(row).toHaveProp(
      'accessibilityLabel',
      expect.stringMatching(new RegExp('^' + name + ', ', 'u')),
    );
    expect(screen.queryByTestId(choice(ordinary.id))).toBeNull();
    await fireEvent.press(row);
  }
  await fixture.attach();
  expect(await screen.findByText('건강 기록 2개')).toBeVisible();
}
const wire = () =>
  fixture.generate.mock.calls
    .map(([request]) => JSON.stringify(request.messages))
    .join('\n')
    .replaceAll('\\', '');

test('sends and cites both types under their exact names', async () => {
  await attachBoth();
  await fixture.pressSend();
  await waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
  const outcome = await fixture.send.mock.results[0]?.value;
  expect(outcome.status).toBe('answer');
  for (const [concept, amount] of [
    ['resting_heart_rate', 57],
    ['walking_heart_rate_average', 93],
  ] as const)
    expect(wire()).toMatch(
      new RegExp(
        `"concept":"${concept}","value":\\{"kind":"quantity","amount":${amount},`,
        'u',
      ),
    );
  expect(wire()).not.toMatch(/"concept":"heart_rate"/u);

  const signal = new AbortController().signal;
  const archive = createArchivedCitationService(async () => fixture.data);
  const opened = await archive.resolve(
    outcome.committedRecordingCitations.target,
    0,
    signal,
  );
  if (opened?.kind !== 'detail') throw new Error('Missing saved source');
  const source = await archive.read(opened.owner, opened.reference, signal);
  if (source.status !== 'available') throw new Error('Unavailable source');
  expect(
    presentEvidenceSource(source.document, readableHealthEvidence).map(
      ({ hero }) => hero?.heading,
    ),
  ).toEqual(['안정 시 심박수', '걷기 평균 심박수']);
});

test.each(['edited', 'deleted'] as const)(
  'a derived row that was %s blocks the send',
  async change => {
    await attachBoth();
    await fixture.db.execute(
      change === 'edited'
        ? "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 99) WHERE id = ?"
        : 'DELETE FROM health_observations WHERE id = ?',
      [resting.id],
    );
    await fixture.pressSend();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.generate).not.toHaveBeenCalled();
  },
);

test('general evidence search in a Conversation still withholds both types', async () => {
  await attachBoth();
  const signal = new AbortController().signal;
  let found = '';
  const send = materialConversationService({
    fake: publicEvidenceFixture(),
    data: fixture.data,
    generate: fixture.generate,
    ragRunner: async ({ workflow }) => {
      const tool = workflow.tools.find(
        ({ id }) => id === appDataReads.personal,
      )!;
      const result = await tool.search({
        operationRunId: 'synthetic-general-search',
        operationKey: 'search',
        input: tool.parseInput({ query: '심박수' })!,
        signal,
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 6,
        maxPayloadBytes: 20_480,
      });
      if ('status' in result) throw new Error('Expected search results.');
      found = result.items.map(({ content }) => content).join('\n');
      return { status: 'unavailable' };
    },
  });
  await send('심박수 기록을 찾아 주세요.', [], signal, {
    inputOrigin: 'composer',
  });
  expect(found).toMatch(/heart_rate/u);
  expect(found).toMatch(/\b71\b/u);
  expect(found).not.toMatch(
    /resting_heart_rate|walking_heart_rate|\b(57|93)\b/u,
  );
});
