import { act, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Alert } from 'react-native';
import { t } from '../../i18n';
import type { ICloudBackupRestoreOptions } from '../../backup/iCloudBackupRestore';
import { ICloudBackupRestoreError } from '../../backup/iCloudBackupRestoreNative';
import { CHECKING_HINT_MS, CHECKING_SLOW_MS } from '../useCheckingPhase';
import { KEY_POLL_INTERVAL_MS } from '../useFirstRunRestore';
import {
  advance,
  deferred,
  installResult,
  offer,
  press,
  renderGate,
  setup,
} from '../firstRunRestoreGateTestSupport';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);
jest.mock('../StartupLoadingScreen', () => ({
  StartupLoadingScreen: () => null,
}));

let announce: jest.SpyInstance;
let focus: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  announce.mockClear();
  focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  // The React Native test preset already mocks these, so calls would carry over.
  focus.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const announced = (text: string) =>
  announce.mock.calls.filter(([said]) => said === text).length;

describe('a slow backup lookup', () => {
  async function slowLookup() {
    const lookup = deferred<(typeof offer)[]>();
    const { dependencies, native } = setup();
    native.restoreOffers.mockReturnValue(lookup.promise);
    await renderGate(dependencies);
    return lookup;
  }

  test('shows the hint at 3 seconds and offers to start fresh at 15', async () => {
    await slowLookup();
    expect(screen.queryByText(t('restore.checkingHint'))).toBeNull();
    await advance(CHECKING_HINT_MS);
    expect(screen.getByText(t('restore.checkingHint'))).toBeTruthy();
    expect(announced(t('restore.checkingHint'))).toBe(0);
    expect(screen.queryByTestId('first-run-restore-start-fresh')).toBeNull();
    await advance(CHECKING_SLOW_MS - CHECKING_HINT_MS);
    expect(screen.queryByText(t('restore.checkingHint'))).toBeNull();
    expect(screen.getByText(t('restore.checkingSlow'))).toBeTruthy();
    expect(announced(t('restore.checkingSlow'))).toBe(1);
    expect(screen.getByText(t('restore.checking.startFresh'))).toBeTruthy();
    await advance(CHECKING_SLOW_MS);
    expect(announced(t('restore.checkingSlow'))).toBe(1);
  });

  test('a result after the person chose to start fresh changes nothing', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const lookup = await slowLookup();
    await advance(CHECKING_SLOW_MS);
    await press('first-run-restore-start-fresh');
    expect(alert.mock.calls[0]?.[1]).toContain(
      t('restore.startFresh.unreachableNote'),
    );
    await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
    expect(screen.getByText('app')).toBeTruthy();
    await act(async () => lookup.resolve([offer]));
    expect(screen.getByText('app')).toBeTruthy();
    expect(screen.queryByTestId('first-run-restore-found')).toBeNull();
  });

  test('a result that arrives before the person decides still shows', async () => {
    const lookup = await slowLookup();
    await advance(CHECKING_SLOW_MS);
    await act(async () => lookup.resolve([offer]));
    expect(screen.getByTestId('first-run-restore-found')).toBeTruthy();
  });
});

describe('the key check button', () => {
  async function waitForKey() {
    const { dependencies, native } = setup();
    native.hasRestoreKey.mockResolvedValue(false);
    await renderGate(dependencies);
    await press('first-run-restore-run');
    expect(screen.getByTestId('first-run-restore-key-waiting')).toBeTruthy();
    return { dependencies, native };
  }

  test('says the key is still missing once per press, never on its own', async () => {
    const stillMissing = t('restore.key.waiting.stillMissing');
    await waitForKey();
    await advance(KEY_POLL_INTERVAL_MS * 2);
    expect(screen.queryByText(stillMissing)).toBeNull();
    expect(announced(stillMissing)).toBe(0);
    await press('first-run-restore-key-check');
    const body = t('restore.key.waiting.body');
    const hint = t('restore.key.waiting.keychainHint');
    const check = t('restore.key.waiting.check');
    expect(
      screen.getByTestId('first-run-restore-key-waiting'),
    ).toHaveTextContent(body + hint + stillMissing + check, { exact: false });
    expect(announced(stillMissing)).toBe(1);
    await press('first-run-restore-key-check');
    expect(announced(stillMissing)).toBe(2);
    await advance(KEY_POLL_INTERVAL_MS * 2);
    expect(announced(stillMissing)).toBe(2);
  });

  test('a late manual miss stays silent after polling resumes the restore', async () => {
    const { dependencies, native } = await waitForKey();
    const manual = deferred<boolean>();
    const download = deferred<typeof installResult>();
    jest.mocked(dependencies.restore).mockReturnValue(download.promise);
    native.hasRestoreKey
      .mockReturnValueOnce(manual.promise)
      .mockResolvedValue(true);
    await press('first-run-restore-key-check');
    await advance(KEY_POLL_INTERVAL_MS);
    expect(screen.getByTestId('first-run-restore-progress')).toBeTruthy();
    await act(async () => manual.resolve(false));
    expect(announced(t('restore.key.waiting.stillMissing'))).toBe(0);
    expect(
      screen.queryByText(t('restore.key.waiting.stillMissing')),
    ).toBeNull();
    await act(async () => download.resolve(installResult));
  });

  test('is busy while it checks and works while an automatic check runs', async () => {
    const { native } = await waitForKey();
    const poll = deferred<boolean>();
    const own = deferred<boolean>();
    native.hasRestoreKey
      .mockReturnValueOnce(poll.promise)
      .mockReturnValueOnce(own.promise);
    await advance(KEY_POLL_INTERVAL_MS);
    await press('first-run-restore-key-check');
    const button = screen.getByTestId('first-run-restore-key-check');
    expect(button.props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => own.resolve(false));
    expect(
      screen.getByTestId('first-run-restore-key-check').props
        .accessibilityState,
    ).toMatchObject({ busy: false });
    expect(announced(t('restore.key.waiting.stillMissing'))).toBe(1);
    await act(async () => poll.resolve(false));
  });

  test('a late automatic answer does not reopen a declined cellular confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { dependencies, native } = await waitForKey();
    native.conditions.mockResolvedValue({ network: 'cellular' });
    const poll = deferred<boolean>();
    native.hasRestoreKey.mockReturnValueOnce(poll.promise);
    await advance(KEY_POLL_INTERVAL_MS);
    native.hasRestoreKey.mockResolvedValue(true);
    await press('first-run-restore-key-check');
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
    expect(screen.getByTestId('first-run-restore-found')).toBeTruthy();
    await act(async () => poll.resolve(true));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(dependencies.restore).not.toHaveBeenCalled();
  });
});

describe('the restore progress', () => {
  async function startRestore() {
    const done = deferred<typeof installResult>();
    let options: ICloudBackupRestoreOptions | undefined;
    const restore = jest.fn(
      async (_snapshotID: string, given: ICloudBackupRestoreOptions) => {
        options = given;
        return done.promise;
      },
    );
    const { dependencies, native } = setup({ restore });
    await renderGate(dependencies);
    await press('first-run-restore-run');
    return { done, native, options: () => options! };
  }

  const status = () => screen.getByTestId('first-run-restore-progress-status');

  test('names each stage once and moves focus when the cancel button goes', async () => {
    const run = await startRestore();
    expect(status().props.children).toBe(t('restore.progress.downloadPlain'));
    expect(announced(t('restore.progress.downloadPlain'))).toBe(1);
    expect(screen.getByText(t('restore.progress.keepOpen'))).toBeTruthy();
    expect(screen.getByTestId('first-run-restore-cancel')).toBeTruthy();
    focus.mockClear();
    await act(async () => run.options().onStage?.('verify'));
    expect(status().props.children).toBe(t('restore.progress.verify'));
    expect(screen.queryByTestId('first-run-restore-cancel')).toBeNull();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    expect(announced(t('restore.progress.verify'))).toBe(0);
    await act(async () => run.options().onStage?.('finish'));
    expect(announced(t('restore.progress.finish'))).toBe(1);
    await act(async () => run.done.resolve(installResult));
    expect(screen.getByTestId('first-run-restore-success')).toBeTruthy();
  });

  test('cancel stops the download without asking and returns to the offer', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const run = await startRestore();
    await press('first-run-restore-cancel');
    const button = screen.getByTestId('first-run-restore-cancel');
    expect(button.props.accessibilityState).toMatchObject({ busy: true });
    expect(button.props.accessibilityLabel).toBe(
      t('restore.progress.cancelling'),
    );
    expect(run.options().cancelled?.()).toBe(true);
    await press('first-run-restore-cancel');
    expect(run.native.cancelRestore).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    // Still on the progress screen until native code finished stopping.
    expect(screen.getByTestId('first-run-restore-progress')).toBeTruthy();
    await act(async () =>
      run.done.reject(new ICloudBackupRestoreError('cancelled')),
    );
    expect(screen.getByTestId('first-run-restore-found')).toBeTruthy();
    expect(screen.queryByTestId('first-run-restore-failed')).toBeNull();
  });
});

test('each new step moves VoiceOver to its title', async () => {
  const { dependencies } = setup();
  await renderGate(dependencies);
  const before = focus.mock.calls.length;
  await press('first-run-restore-run');
  expect(focus.mock.calls.length).toBeGreaterThan(before);
});
