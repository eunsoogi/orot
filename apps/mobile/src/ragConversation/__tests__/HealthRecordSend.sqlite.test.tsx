import { formatDateTime } from '../../i18n';
import { providerFailure } from '@orot/model-runtime';
import {
  expectRefusedHealthAttachment,
  expectSmallerHealthAttachmentAnswered,
  expectProviderContextRefusal,
} from '../testSupport/expectRefusedHealthAttachment';
import '../testSupport/mockDirectPhotoPorts';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  healthRecordPicker,
  pressurePair,
  syntheticAnswer,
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
const chosen = 'health-record-choice-health_observation:chosen-mass';
const records = [
  healthObservation('chosen-mass', 'body_mass', at),
  {
    ...healthObservation('other-mass', 'body_mass', '2026-09-13T00:00:00Z'),
    value: { kind: 'quantity' as const, amount: 4321, unit: 'kg' },
  },
  ...pressurePair('reading', '2026-09-11T09:00:00Z'),
];
let alert: jest.SpyInstance;
let fixture: HealthRecordPickerFixture;
beforeEach(async () => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  fixture = await healthRecordPicker(records, mockProtection);
});
afterEach(async () => {
  await fixture.dispose();
  alert.mockRestore();
});

async function attachMass() {
  await fixture.open();
  await fireEvent.press(await screen.findByTestId(chosen));
  await fixture.attach();
  await screen.findByTestId('conversation-health-selection');
}
const idle = () =>
  waitFor(() => {
    const session = fixture.store.getSnapshot().sessions[0]!;
    expect(session.busy || Boolean(session.preparingSend)).toBe(false);
  });

test('sends exactly the ticked rows after consent and keeps an openable source', async () => {
  await fixture.open();
  await fireEvent.press(await screen.findByTestId(chosen));
  await fireEvent.press(
    screen.getByTestId('health-record-choice-blood_pressure:reading'),
  );
  await fixture.attach();
  expect(await screen.findByText('건강 기록 2개')).toBeVisible();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.boundary.confirm).not.toHaveBeenCalled();

  await fixture.pressSend();
  await waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
  const outcome = await fixture.send.mock.results[0]?.value;
  expect(outcome).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining(syntheticAnswer),
  });
  expect(fixture.boundary.confirm).toHaveBeenCalledWith(
    '건강 기록 2개',
    expect.objectContaining({ recipient: fixture.model.recipient }),
    expect.anything(),
  );
  const wire = JSON.stringify(fixture.generate.mock.calls[0]![0].messages);
  expect(wire).toContain('selected_health_records');
  expect(wire).toContain(formatDateTime(new Date(at)));
  expect(wire).not.toContain(at);
  expect(wire).toMatch(/120/u);
  expect(wire).not.toMatch(/4321|chosen-mass|other-mass|reading-systolic/u);
  await idle();
  expect(screen.queryByTestId('conversation-health-selection')).toBeNull();

  const target = outcome.committedRecordingCitations.target;
  const signal = new AbortController().signal;
  const archive = createArchivedCitationService(async () => fixture.data);
  const opened = await archive.resolve(target, 0, signal);
  if (opened?.kind !== 'detail') throw new Error('Missing saved source');
  const read = () => archive.read(opened.owner, opened.reference, signal);
  const document = await read();
  expect(document.status).toBe('available');
  expect(JSON.stringify(document)).toContain('chosen-mass');
  expect(JSON.stringify(document)).not.toContain('other-mass');
  await fixture.db.execute('DELETE FROM health_observations WHERE id = ?', [
    'chosen-mass',
  ]);
  expect((await read()).status).not.toBe('available');
});

test.each(['edited', 'deleted', 'announced deletion'] as const)(
  'a row that was %s after attaching is never sent',
  async change => {
    await attachMass();
    if (change === 'edited')
      await fixture.db.execute(
        "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 99) WHERE id = 'chosen-mass'",
      );
    else
      await fixture.db.execute(
        "DELETE FROM health_observations WHERE id = 'chosen-mass'",
      );
    if (change === 'announced deletion')
      await act(async () =>
        notifyLocalSourceDeleted('local', new Set(['chosen-mass'])),
      );
    await fixture.pressSend();
    await idle();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]![0]).toMatch(/바뀌었거나 삭제돼 보내지/u);
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.generate).not.toHaveBeenCalled();
    // The question survives, and the text can go once the card is removed.
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      '선택한 기록을 설명해 주세요.',
    );
    await fireEvent.press(screen.getByTestId('conversation-health-remove'));
    expect(screen.queryByTestId('conversation-health-selection')).toBeNull();
  },
);

test.each(['locked', 'declined', 'unsupported'] as const)(
  'a %s send transfers nothing and keeps the attachment',
  async reason => {
    await attachMass();
    if (reason === 'locked') fixture.boundary.lock();
    if (reason === 'declined')
      fixture.boundary.confirm.mockResolvedValue(false);
    if (reason === 'unsupported') fixture.model.toolCalling = false;
    await fixture.pressSend();
    await idle();
    expect(fixture.generate).not.toHaveBeenCalled();
    expect(screen.getByTestId('conversation-health-selection')).toBeVisible();
    if (reason !== 'declined')
      expect(fixture.boundary.confirm).not.toHaveBeenCalled();
    if (reason === 'unsupported')
      expect(alert).toHaveBeenCalledWith(
        '선택한 모델로는 이 첨부 자료를 처리할 수 없어요. 다른 모델을 선택해 주세요.',
      );
    else expect(alert).not.toHaveBeenCalled();
  },
);

test('a changed model keeps the rows but asks consent for its own recipient', async () => {
  await attachMass();
  fixture.model.recipient = 'Second synthetic recipient';
  await fixture.changeModel(2);
  expect(screen.getByTestId('conversation-health-selection')).toBeVisible();
  await fixture.pressSend();
  await waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
  expect(fixture.boundary.confirm).toHaveBeenCalledWith(
    '건강 기록 1개',
    expect.objectContaining({ recipient: 'Second synthetic recipient' }),
    expect.anything(),
  );
  await idle();
});

test('a recipient change during consent stops the request', async () => {
  await attachMass();
  fixture.boundary.confirm.mockImplementation(async () => {
    fixture.model.recipient = 'Replaced synthetic recipient';
    return true;
  });
  await fixture.pressSend();
  await idle();
  expect(fixture.boundary.confirm).toHaveBeenCalledTimes(1);
  expect(fixture.generate).not.toHaveBeenCalled();
});

test.each(['cloud', 'on-device'] as const)(
  'an oversized %s choice gets only the input notice and retains its exact draft',
  async provider => {
    await fixture.dispose();
    fixture = await healthRecordPicker(records, mockProtection, provider, true);
    const note = '합성 기록 😀 '.repeat(2_000);
    await fixture.repository.put('health_observation', {
      ...healthObservation('long-note', 'synthetic note', at),
      value: { kind: 'text', text: note },
    });
    await fixture.open();
    await fireEvent.press(
      await screen.findByTestId(
        'health-record-choice-health_observation:long-note',
      ),
    );
    await fixture.attach();
    await screen.findByTestId('conversation-health-selection');
    const documents = fixture.store.directPhotoDrafts.documents;
    const pinned = documents.find('health');
    expect(pinned).toBeDefined();
    const originalRecords = pinned!.pin.records;
    const originalDraft = fixture.store.getSnapshot().sessions[0]!.draft;
    await fixture.pressSend();
    await idle();
    expectRefusedHealthAttachment(
      fixture,
      alert,
      pinned!,
      originalRecords,
      originalDraft,
    );
    // A smaller selected record can still be sent without a second size notice.
    await fireEvent.press(screen.getByTestId('conversation-health-remove'));
    await attachMass();
    await fixture.pressSend();
    await idle();
    await expectSmallerHealthAttachmentAnswered(fixture, alert);
  },
);

test.each(['cloud', 'on-device'] as const)(
  'an under-limit attachment refused by the %s model retains its actual provider context notice',
  async provider => {
    await fixture.dispose();
    fixture = await healthRecordPicker(records, mockProtection, provider, true);
    await attachMass();
    fixture.generate.mockResolvedValueOnce(
      providerFailure({
        code: 'context_limit',
        message: 'Synthetic private provider detail',
        retryable: false,
      }),
    );
    await fixture.pressSend();
    await idle();
    expectProviderContextRefusal(fixture, alert);
  },
);
