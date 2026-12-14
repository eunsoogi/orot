import { CURRENT_SCHEMA_VERSION } from '@orot/storage';
import { act, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { t } from '../../i18n';
import {
  advance,
  deferred,
  installResult,
  offer,
  press,
  renderGate,
  setup,
} from '../firstRunRestoreGateTestSupport';
import { CHECKING_SLOW_MS } from '../useCheckingPhase';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);
jest.mock('../StartupLoadingScreen', () => ({
  StartupLoadingScreen: () => null,
}));

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const newerOffer = { ...offer, schemaVersion: CURRENT_SCHEMA_VERSION + 1 };
const warning = t('restore.startFresh.newerSchemaNote');
const startFresh = () => press('first-run-restore-start-fresh');

test('starting fresh from a known newer offer first warns about reinstalling', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { dependencies, native } = setup();
  native.restoreOffers.mockResolvedValue([newerOffer]);

  await renderGate(dependencies);
  expect(screen.getByTestId('first-run-restore-found')).toBeTruthy();
  await startFresh();
  expect(alert.mock.calls[0]?.[1]).toContain(warning);
  expect(screen.queryByText('app')).toBeNull();

  await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
  expect(screen.getByText('app')).toBeTruthy();
  expect(dependencies.restore).not.toHaveBeenCalled();
});

test.each([
  { kind: 'newer', backup: newerOffer, needsWarning: true },
  { kind: 'compatible', backup: offer, needsWarning: false },
])(
  'a $kind offer arriving while the confirmation is open checks its version before starting fresh',
  async ({ backup, needsWarning }) => {
    jest.useFakeTimers();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const lookup = deferred<(typeof offer)[]>();
    const { dependencies, native } = setup();
    native.restoreOffers.mockReturnValue(lookup.promise);

    await renderGate(dependencies);
    await advance(CHECKING_SLOW_MS);
    await startFresh();
    expect(alert.mock.calls[0]?.[1]).toContain(
      t('restore.startFresh.unreachableNote'),
    );
    expect(alert.mock.calls[0]?.[1]).not.toContain(warning);
    await act(async () => lookup.resolve([backup]));

    await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
    if (needsWarning) {
      expect(screen.queryByText('app')).toBeNull();
      expect(alert).toHaveBeenCalledTimes(2);
      expect(alert.mock.calls[1]?.[1]).toContain(warning);
      expect(alert.mock.calls[1]?.[2]?.[0]?.style).toBe('cancel');
      await act(async () => alert.mock.calls[1]?.[2]?.[1]?.onPress?.());
    } else {
      expect(alert).toHaveBeenCalledTimes(1);
    }
    expect(screen.getByText('app')).toBeTruthy();
    expect(dependencies.restore).not.toHaveBeenCalled();
  },
);

test('a stalled cancel and download still allow a confirmed fresh start', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const download = deferred<typeof installResult>();
  const cancel = deferred<null>();
  const { dependencies, native } = setup({ restore: () => download.promise });
  native.cancelRestore.mockReturnValue(cancel.promise);
  await renderGate(dependencies);
  await press('first-run-restore-run');
  expect(screen.queryByTestId('first-run-restore-start-fresh')).toBeNull();
  await press('first-run-restore-cancel');
  expect(screen.getByText(t('restore.progress.cancelling'))).toBeTruthy();
  await startFresh();
  expect(alert.mock.calls[0]?.[1]).toContain(t('restore.startFresh.body'));
  expect(screen.queryByText('app')).toBeNull();
  await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
  expect(screen.getByText('app')).toBeTruthy();
  await act(async () => {
    cancel.resolve(null);
    download.reject(new Error('late failure'));
  });
  expect(screen.getByText('app')).toBeTruthy();
});
