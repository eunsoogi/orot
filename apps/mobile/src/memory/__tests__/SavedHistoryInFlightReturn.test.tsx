import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ManualHistoryScreenRecord } from '../../manualHistory/types';
import { openLocalManualHistoryRepository } from '../../manualHistory/localRepository';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { bindSavedMemoryDatabase } from '../savedMemoryReturn';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { unifySavedMemories } from '../unifiedSavedMemories';

jest.mock('../../manualHistory/localRepository', () => ({
  openLocalManualHistoryRepository: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface: ({
      children,
    }: {
      children: import('react').ReactNode;
    }) => children,
  }),
);

const original: ManualHistoryScreenRecord = {
  id: 'original',
  kind: 'note',
  title: 'Original synthetic record',
  details: 'Original details',
  effectiveDate: { status: 'unknown' },
  recordedAt: '2030-01-01T00:00:00Z',
  provenance: { origin: 'user_reported' },
  reviewState: { status: 'unreviewed' },
};
const corrected = {
  ...original,
  id: 'corrected',
  title: 'Verified correction',
};
const before = AppState.currentState;
afterEach(() => {
  AppState.currentState = before;
  jest.restoreAllMocks();
});
function hold<T>() {
  let finish!: (value: T) => void;
  const promise = new Promise<T>(resolve => {
    finish = resolve;
  });
  return { finish, promise };
}

async function mount(firstHistory?: Promise<ManualHistoryScreenRecord[]>) {
  AppState.currentState = 'active';
  const move = installReportAppState();
  const witness = reportNativeWitness();
  jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
  let entry = original;
  const current = () => true;
  const load = jest.fn(async () => {
    const rows = unifySavedMemories([], [entry]);
    bindSavedMemoryDatabase(rows, current);
    return rows;
  });
  const history = jest.fn(async () =>
    entry === original ? [original] : [original, entry],
  );
  if (firstHistory) history.mockReturnValueOnce(firstHistory);
  const correct = jest.fn<Promise<ManualHistoryScreenRecord>, []>();
  jest.mocked(openLocalManualHistoryRepository).mockResolvedValue({
    history,
    correct,
    list: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
  });
  await render(
    <SavedMemoryDetail memoryId="manual-history:original" load={load} />,
  );
  const suspend = async () => {
    jest
      .mocked(witness.adapter.protectedDataAvailable)
      .mockResolvedValueOnce(null);
    await move('background');
    await move('active');
  };
  const resume = async () => {
    await move('background');
    await move('active');
  };
  return {
    load,
    history,
    correct,
    suspend,
    resume,
    commit: () => {
      entry = corrected;
    },
  };
}

test('an unfinished first history read survives an app switch and reads once', async () => {
  const held = hold<ManualHistoryScreenRecord[]>();
  const { history, suspend, resume } = await mount(held.promise);
  await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
  await suspend();
  await act(() => held.finish([original]));
  expect(await screen.findByText(original.title)).toBeVisible();
  await resume();
  expect(screen.getByText(original.title)).toBeVisible();
  expect(history).toHaveBeenCalledTimes(1);
});

test('a committed correction is shown from its own commit, not from the return', async () => {
  const { correct, load, suspend, resume, commit } = await mount();
  const held = hold<ManualHistoryScreenRecord>();
  correct.mockReturnValueOnce(held.promise);
  await fireEvent.press(await screen.findByTestId('manual-history-correct'));
  await fireEvent.changeText(
    screen.getByTestId('manual-history-title-input'),
    corrected.title,
  );
  const save = fireEvent.press(screen.getByTestId('manual-history-save'));
  await waitFor(() => expect(correct).toHaveBeenCalledTimes(1));
  await suspend();
  commit();
  held.finish(corrected);
  await save;
  expect(
    await screen.findByTestId('manual-history-current-title'),
  ).toHaveTextContent(corrected.title);
  const loads = load.mock.calls.length;
  await resume();
  expect(screen.getByTestId('manual-history-current-title')).toHaveTextContent(
    corrected.title,
  );
  expect(screen.queryByTestId('manual-history-save')).toBeNull();
  expect(correct).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(loads);
});

test('an app switch keeps the deletion confirmation usable and cancel available', async () => {
  const { suspend } = await mount();
  await fireEvent.press(await screen.findByTestId('manual-history-delete'));
  await suspend();
  const confirm = screen.getByTestId('manual-history-confirm-delete');
  expect(confirm).toBeEnabled();
  expect(confirm.props.accessibilityState.busy).toBe(false);
  const cancel = screen.getByTestId('manual-history-cancel-delete');
  expect(cancel).toBeEnabled();
  await fireEvent.press(cancel);
  expect(screen.queryByTestId('manual-history-delete-confirmation')).toBeNull();
});
