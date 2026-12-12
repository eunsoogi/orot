import { act, renderHook } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { readInitialOverviewAllHistoryAbsence } from './overviewAllHistoryPresence';
import { useInitialOverviewAllHistoryAbsence } from './useInitialOverviewAllHistoryAbsence';

jest.mock('../../storage/canonicalEvidenceOwner', () => ({
  currentCanonicalEvidenceOwner: jest.fn(),
}));
jest.mock('./overviewAllHistoryPresence');

test('one protected read after readiness; loss and return do not recheck', async () => {
  const currentDatabase = jest.mocked(currentCanonicalEvidenceOwner);
  let retire = () => {};
  jest
    .mocked(readInitialOverviewAllHistoryAbsence)
    .mockImplementation(async (_owner, _signal, _current, publish) => {
      publish(() => true);
      retire = () => publish();
    });
  const hook = await renderHook(useInitialOverviewAllHistoryAbsence, {
    initialProps: false,
  });
  expect(currentDatabase).not.toHaveBeenCalled();
  await hook.rerender(true);
  expect(hook.result.current).toBeUndefined();
  expect(readInitialOverviewAllHistoryAbsence).not.toHaveBeenCalled();

  const synthetic = {} as SqlDatabase;
  currentDatabase.mockReturnValue(synthetic);
  await hook.rerender(true);
  expect(hook.result.current).toBe('verified-empty');
  await hook.rerender(false);
  await hook.rerender(true);
  expect(hook.result.current).toBe('verified-empty');
  await act(() => retire());
  expect(hook.result.current).toBeUndefined();
  await hook.rerender(false);
  await hook.rerender(true);
  expect(hook.result.current).toBeUndefined();
  expect(readInitialOverviewAllHistoryAbsence).toHaveBeenCalledTimes(1);
});
