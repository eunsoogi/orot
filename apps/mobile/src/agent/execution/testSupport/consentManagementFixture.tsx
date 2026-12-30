import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../../../storage/inferenceConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../../storage/unifiedConsentChoices';
import { finishConsentReset } from '../consentRevision';
import { UnifiedConsentManagementSection } from '../UnifiedConsentManagementSection';

/** What the stored transfer consents answer, and who hears a change. */
const mockTransfers = {
  read: async () => false as boolean,
  notify: () => {},
};
export const transfers = mockTransfers;
jest.mock('../../../storage/storedTransferConsent', () => ({
  transferConsentStored: () => mockTransfers.read(),
  subscribeTransferConsents: (listener: () => void) => {
    mockTransfers.notify = listener;
    return () => {};
  },
}));

jest.mock('../../../storage/inferenceConsentStorage', () => ({
  resetInferenceConsentReceipts: jest.fn(),
  withdrawOverseasTransfer: jest.fn(),
}));

export const row = 'unified-consent-overseas-transfer';
export const transferRow = 'unified-consent-transfer';
export const reset = jest.mocked(resetInferenceConsentReceipts);
export const withdrawOverseas = jest.mocked(withdrawOverseasTransfer);
export const openNotice = jest.fn();
export const openTransferNotice = jest.fn();
let connection: ReturnType<typeof openSqliteTestDatabase>;

beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
  const store = createUnifiedConsentChoicesStore(connection.database);
  jest.spyOn(unifiedConsentChoicesStore, 'read').mockImplementation(store.read);
  jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(store.choose);
  reset.mockImplementation(async () => {
    mockTransfers.read = async () => false;
  });
  withdrawOverseas.mockImplementation(() =>
    store.choose({ overseasTransfer: false }),
  );
});
afterEach(() => {
  finishConsentReset();
  jest.restoreAllMocks();
  reset.mockReset();
  withdrawOverseas.mockReset();
  openNotice.mockReset();
  openTransferNotice.mockReset();
  connection.close();
});

export const box = (id = row) => screen.getByTestId(`${id}-checkbox`);
export const state = (id = row) => box(id).props.accessibilityState;
export const stored = () => unifiedConsentChoicesStore.read();
export async function open(
  selected = true,
  onClearingChange?: jest.Mock,
  transfer = selected,
) {
  mockTransfers.read = async () => transfer;
  if (selected)
    await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  jest.mocked(unifiedConsentChoicesStore.choose).mockClear();
  const view = await render(
    <UnifiedConsentManagementSection
      onClearingChange={onClearingChange}
      onOpenOverseasNotice={openNotice}
      onOpenTransferNotice={openTransferNotice}
    />,
  );
  await waitFor(() => {
    expect(state()).toEqual({ checked: selected, disabled: !selected });
    expect(state(transferRow)).toEqual({
      checked: transfer,
      disabled: !transfer,
    });
  });
  return view;
}
/** The press starts the reset; the test decides when it settles. */
const answer = ({ onPress }: AlertButton) =>
  act(async () => {
    onPress?.();
  });
/** Unticks a row; the test presses a button of the confirmation. */
export async function untick(id = row) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(box(id));
  const call = alert.mock.calls.at(-1)!;
  alert.mockRestore();
  return {
    texts: [call[0], call[1], ...call[2]!.map(({ text }) => text)],
    cancel: () => answer(call[2]![0]!),
    confirm: () => answer(call[2]![1]!),
  };
}
