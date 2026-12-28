import '../../../test-support/mocks/hiddenSymbols';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { createManualHistoryTestRepository } from '../../../test-support/manualHistoryTestRepository';
import ManualHistoryForm from '../../manualHistory/ManualHistoryForm';
import type { NavigationLeaveStateRegistration } from '../../navigation/useNavigationLeaveStateRegistration';
import { NavigationLeaveStateRegistrationProvider } from '../../navigation/useNavigationLeaveStateRegistration';
import { HistoryMemoryDetail } from '../HistoryMemoryDetail';
import { expectCorrectionActionsSaving } from '../testSupport/manualHistoryCorrectionAssertions';

// Observe the form callback while rendering the real fields, so rapid saves reach the owner's guard.
jest.mock('../../manualHistory/ManualHistoryForm', () => {
  const Actual = jest.requireActual(
    '../../manualHistory/ManualHistoryForm',
  ).default;
  return { __esModule: true, default: jest.fn(props => <Actual {...props} />) };
});

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const typeTitle = (text: string) =>
  fireEvent.changeText(screen.getByTestId('manual-history-title-input'), text);

afterEach(() =>
  act(() => Dimensions.set({ window: originalWindow, screen: originalScreen })),
);

/** Opens a saved record with a known date in the reachable Memory detail. */
async function openRecord() {
  const repository = createManualHistoryTestRepository();
  const record = await repository.create({
    kind: 'note',
    title: 'Synthetic original',
    details: 'Synthetic original details.',
    effectiveDate: { status: 'known', date: '2024-05-10' },
  });
  let source: Parameters<NavigationLeaveStateRegistration>[0] | undefined;
  const register: NavigationLeaveStateRegistration = value => {
    source = value;
    return () => {
      source = undefined;
    };
  };
  const openRepository = async () => repository;
  await render(
    <NavigationLeaveStateRegistrationProvider registerLeaveState={register}>
      <HistoryMemoryDetail
        record={record}
        onChanged={jest.fn()}
        onDeleted={jest.fn()}
        openRepository={openRepository}
      />
    </NavigationLeaveStateRegistrationProvider>,
  );
  return { repository, record, leaveState: () => source?.readState() };
}

test('locks a second save and closing until a failure, then keeps the whole input for a retry', async () => {
  const { repository, record } = await openRecord();
  let rejectSave: (reason: Error) => void = () => undefined;
  const correct = jest.spyOn(repository, 'correct').mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectSave = reject;
      }),
  );
  await press('manual-history-correct');
  await typeTitle('Synthetic pending record');
  await press('manual-history-kind-procedure');
  await press('manual-history-date-unknown');
  const save = jest.mocked(ManualHistoryForm).mock.calls.at(-1)![0].onSave;
  const input = {
    kind: 'procedure' as const,
    title: 'Synthetic pending record',
    details: 'Synthetic original details.',
    effectiveDate: { status: 'unknown' as const },
  };
  const pending: Promise<void>[] = [];
  await act(async () => {
    pending.push(save(input), save(input));
  });
  expect(correct).toHaveBeenCalledTimes(1);
  expectCorrectionActionsSaving();
  await press('manual-history-form-close');
  expect(screen.getByTestId('manual-history-form')).toBeTruthy();
  await act(async () => {
    rejectSave(new Error('Synthetic failed save'));
    await Promise.all(pending);
  });
  expect(screen.getByDisplayValue('Synthetic pending record')).toBeTruthy();
  expect(screen.getByDisplayValue('Synthetic original details.')).toBeTruthy();
  expect(
    screen.getByTestId('manual-history-kind-procedure').props.accessibilityState
      .selected,
  ).toBe(true);
  expect(
    screen.getByTestId('manual-history-date-unknown-selected'),
  ).toBeTruthy();
  expect(screen.getByTestId('manual-history-save')).toBeEnabled();
  await press('manual-history-save');
  expect(await repository.list()).toMatchObject([
    { ...input, supersedesId: record.id },
  ]);
});

test('closing an edit changes neither the saved record nor its shown date', async () => {
  const { repository, record } = await openRecord();
  await press('manual-history-correct');
  await typeTitle('Synthetic unsaved edit');
  await press('manual-history-date-unknown');
  await press('manual-history-form-close');
  expect(await repository.list()).toEqual([record]);
  expect(screen.getByTestId('manual-history-current-title')).toHaveTextContent(
    'Synthetic original',
  );
  expect(screen.getByTestId('manual-history-date-detail')).toHaveTextContent(
    '기준일: 2024-05-10',
  );
});

test('a closed draft stays behind the leave guard until it is saved', async () => {
  const { repository, leaveState } = await openRecord();
  const correctEntry = repository.correct.bind(repository);
  let finishSave: () => void = () => undefined;
  jest.spyOn(repository, 'correct').mockImplementation(async (id, input) => {
    await new Promise<void>(resolve => {
      finishSave = resolve;
    });
    return correctEntry(id, input);
  });
  expect(leaveState()?.hasUnsavedChanges).toBe(false);
  await press('manual-history-correct');
  expect(leaveState()?.hasUnsavedChanges).toBe(false);
  await typeTitle('Synthetic leave-guard draft');
  expect(leaveState()?.hasUnsavedChanges).toBe(true);
  await press('manual-history-form-close');
  expect(leaveState()).toMatchObject({
    canLeave: true,
    hasUnsavedChanges: true,
  });
  await press('manual-history-correct');
  expect(screen.getByDisplayValue('Synthetic leave-guard draft')).toBeTruthy();
  const saveRequest = press('manual-history-save');
  await waitFor(() =>
    expect(leaveState()).toMatchObject({
      canLeave: false,
      hasUnsavedChanges: true,
      hasOngoingOperation: true,
    }),
  );
  expectCorrectionActionsSaving();
  await act(async () => finishSave());
  await saveRequest;
  await waitFor(() =>
    expect(leaveState()).toMatchObject({
      canLeave: true,
      hasUnsavedChanges: false,
    }),
  );
});

test('a failed save keeps the draft and its leave protection', async () => {
  const { repository, leaveState } = await openRecord();
  jest
    .spyOn(repository, 'correct')
    .mockRejectedValue(new Error('Synthetic storage failure.'));
  await press('manual-history-correct');
  await typeTitle('Synthetic storage-failed draft');
  await press('manual-history-save');
  expect(
    await screen.findByText(
      '건강 기록을 저장하지 못했어요. 다시 시도해 주세요.',
    ),
  ).toBeTruthy();
  expect(
    screen.getByDisplayValue('Synthetic storage-failed draft'),
  ).toBeTruthy();
  expect(leaveState()).toMatchObject({
    canLeave: true,
    hasUnsavedChanges: true,
  });
});

test('keeps the correction history and an open delete confirmation when the window changes', async () => {
  const repository = createManualHistoryTestRepository();
  const draft = {
    kind: 'diagnosis_history' as const,
    title: 'Synthetic original history',
    details: 'Synthetic original details.',
    effectiveDate: { status: 'unknown' as const },
  };
  const original = await repository.create(draft);
  const corrected = await repository.correct(original.id, {
    ...draft,
    kind: 'procedure',
    correctionNote: 'Synthetic correction note.',
  });
  const openRepository = async () => repository;
  await render(
    <HistoryMemoryDetail
      record={corrected}
      onChanged={jest.fn()}
      onDeleted={jest.fn()}
      openRepository={openRepository}
    />,
  );
  await press('manual-history-delete');
  const expectKept = () => {
    for (const id of [
      'manual-history-correction-history',
      'manual-history-delete-confirmation',
    ])
      expect(screen.getByTestId(id)).toBeTruthy();
    for (const [version, kind] of [
      [original, '진단 또는 과거 병력'],
      [corrected, '시술 또는 수술'],
    ] as const) {
      const row = within(
        screen.getByTestId('manual-history-version-' + version.id),
      );
      expect(row.getByText(kind)).toBeTruthy();
      const time = new Date(version.recordedAt).toLocaleString();
      expect(row.getByText('기록 시각: ' + time)).toBeTruthy();
    }
    expect(
      screen.getByText('수정 메모: Synthetic correction note.'),
    ).toBeTruthy();
  };
  for (const [width, fontScale] of [
    [900, 1],
    [900, 1.5],
    [540, 1.5],
    [1040, 1.5],
  ]) {
    const size = { ...originalWindow, width, fontScale };
    await act(() => Dimensions.set({ window: size, screen: size }));
    expectKept();
  }
  await press('manual-history-cancel-delete');
  for (const id of ['manual-history-delete', 'manual-history-correct'])
    expect(screen.getByTestId(id)).toBeTruthy();
});
