import * as Keychain from '../../storage/deviceKeychain';
import { finishConsentReset } from '../../agent/execution/consentRevision';
import {
  finishEarlierWithdrawals,
  inferenceConsentReceipts,
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../../storage/inferenceConsentStorage';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { mealMenuAutoAnalysisStore } from '../../diet/mealMenuAutoAnalysisSetting';
import { mealRecordSharingStore } from '../../storage/mealRecordSharingStorage';
import {
  withdrawalMarks,
  withdrawalUnfinished,
} from '../../storage/withdrawalMarks';
import {
  closeTransferPaths,
  names,
  openTransferPaths,
  paths,
  requestsFor,
  storedGrants,
  storeGrant,
} from '../testSupport/overseasTransferPaths';

jest.mock(
  '../../storage/deviceKeychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
// The gate and its marks are the real ones here, over that synthetic Keychain.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
jest.mock('../../storage/withdrawalMarks', () =>
  jest.requireActual('../../storage/withdrawalMarks'),
);
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));

const failure = new Error('Synthetic storage failure');
const none = names.map(() => 0);
const requests = async () => {
  const sent: number[] = [];
  for (const name of names) sent.push(await requestsFor(paths[name]!));
  return sent;
};
/** A new process has only what was stored. */
const relaunch = () => finishConsentReset();

let selection: ReturnType<typeof openTransferPaths>;
let clearGrants: jest.Mock;
let before: Awaited<ReturnType<typeof storedGrants>>;
beforeEach(async () => {
  selection = openTransferPaths();
  // Both consents are stored, and every path sends.
  for (const [index, name] of names.entries())
    await storeGrant(paths[name]!, index + 1);
  await selection.choose(true);
  before = await storedGrants();
  expect(before).not.toContain(null);
  expect(await requests()).not.toContain(0);
  clearGrants = jest.fn(async () => undefined);
  jest
    .mocked(settingsConsentRepository)
    .mockResolvedValue({ clear: clearGrants } as never);
  jest.spyOn(inferenceConsentReceipts, 'clear').mockResolvedValue();
  jest.spyOn(mealMenuAutoAnalysisStore, 'write').mockResolvedValue();
  jest.spyOn(mealRecordSharingStore, 'write').mockResolvedValue();
  jest.spyOn(mealRecordSharingStore, 'read').mockResolvedValue('off');
});
afterEach(async () => {
  closeTransferPaths();
  relaunch();
  await withdrawalMarks.clear('transfers');
  await withdrawalMarks.clear('overseas');
});

test('an overseas withdrawal that could not be stored sends nothing after a relaunch, and works again after the retry and a new choice', async () => {
  jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockRejectedValueOnce(failure);
  await expect(withdrawOverseasTransfer()).rejects.toBe(failure);
  expect(await requests()).toEqual(none);
  relaunch();
  // What could not be changed is still stored, and grants nothing.
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: true,
  });
  expect(await storedGrants()).toEqual(before);
  expect(await requests()).toEqual(none);
  expect(await withdrawalUnfinished('overseas')).toBe(true);
  expect(await withdrawalUnfinished('transfers')).toBe(false);

  await withdrawOverseasTransfer();
  relaunch();
  expect(await withdrawalUnfinished('overseas')).toBe(false);
  expect(await requests()).toEqual(none);
  expect(await storedGrants()).toEqual(before);
  await selection.choose(true);
  expect(await requests()).not.toContain(0);
});

test('photo consents that could not be deleted stop every transfer after a relaunch and leave the overseas choice', async () => {
  jest.mocked(inferenceConsentReceipts.clear).mockRejectedValueOnce(failure);
  await expect(resetInferenceConsentReceipts()).rejects.toBe(failure);
  relaunch();
  expect(await requests()).toEqual(none);
  expect(await withdrawalUnfinished('transfers')).toBe(true);
  expect(await withdrawalUnfinished('overseas')).toBe(false);
  // Finishing the other withdrawal does not end this one.
  await withdrawOverseasTransfer();
  await selection.choose(true);
  relaunch();
  expect(await requests()).toEqual(none);

  await resetInferenceConsentReceipts();
  relaunch();
  expect(await withdrawalUnfinished('transfers')).toBe(false);
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: true,
  });
});

test('a save finishes only what was left, and fails while that still fails', async () => {
  await finishEarlierWithdrawals();
  expect(clearGrants).not.toHaveBeenCalled();
  expect(await requests()).not.toContain(0);

  const choose = jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure);
  choose.mock.calls.length = 0;
  await expect(withdrawOverseasTransfer()).rejects.toBe(failure);
  relaunch();
  await expect(finishEarlierWithdrawals()).rejects.toBe(failure);
  relaunch();
  expect(await requests()).toEqual(none);
  await finishEarlierWithdrawals();
  expect(choose).toHaveBeenCalledTimes(3);
  expect(clearGrants).not.toHaveBeenCalled();
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: false,
  });
  expect(await withdrawalUnfinished('overseas')).toBe(false);
});

test('a mark that cannot be read sends nothing and removes nothing', async () => {
  const read = jest.mocked(Keychain.getGenericPassword);
  const working = read.getMockImplementation()!;
  read.mockImplementation(async () => {
    throw failure;
  });
  expect(await requests()).toEqual(none);
  read.mockImplementation(working);
  expect(await storedGrants()).toEqual(before);
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: true,
  });
});

test('a mark that cannot be stored does not fail a withdrawal that is stored', async () => {
  jest.mocked(Keychain.setGenericPassword).mockRejectedValueOnce(failure);
  await withdrawOverseasTransfer();
  relaunch();
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: false,
  });
  expect(await requests()).toEqual(none);
});

test('a mark that cannot be removed keeps the withdrawal open for another try', async () => {
  jest.mocked(Keychain.resetGenericPassword).mockRejectedValueOnce(failure);
  await expect(withdrawOverseasTransfer()).rejects.toBe(failure);
  relaunch();
  expect(await withdrawalUnfinished('overseas')).toBe(true);
  await withdrawOverseasTransfer();
  expect(await withdrawalUnfinished('overseas')).toBe(false);
});
