import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Linking } from 'react-native';
import { restoreStageKeys } from '../../backup/iCloudBackupRestoreCopy';
import { t } from '../../i18n';
import { deferred } from '../firstRunRestoreGateTestSupport';
import { StartupStoredDataRecoveryScreen } from '../StartupStoredDataRecoveryScreen';
import {
  availableStoredDataRestore,
  StoredDataRestoreError,
} from '../storedDataRestore';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);

const spyOnAnnouncements = () =>
  jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});

const restore = (run: () => Promise<void>) => ({
  title: 'storageRecovery.restore.title' as const,
  body: 'storageRecovery.restore.body' as const,
  action: 'storageRecovery.restore.link' as const,
  run,
});

test('without the iCloud restore bridge no in-app restore is connected', () => {
  expect(availableStoredDataRestore()).toBeUndefined();
});

test('a restore that cannot help with this problem is not offered', async () => {
  const available = jest.fn(async () => false);
  await render(
    <StartupStoredDataRecoveryScreen
      reason="key-missing"
      code="c"
      onCheckAgain={jest.fn()}
      restore={{ ...restore(async () => {}), available }}
    />,
  );
  await act(async () => {});
  expect(available).toHaveBeenCalledWith('key-missing');
  expect(screen.queryByTestId('startup-stored-data-app-restore')).toBeNull();
});

test('a restore that stopped shows its own reason, and a declined one nothing', async () => {
  const onCheckAgain = jest.fn();
  const run = jest
    .fn<Promise<void>, []>()
    .mockRejectedValueOnce(new StoredDataRestoreError('키가 아직 없어요'))
    .mockRejectedValueOnce(new StoredDataRestoreError('cancelled', true));
  await render(
    <StartupStoredDataRecoveryScreen
      reason="file-missing"
      code="c"
      onCheckAgain={onCheckAgain}
      restore={restore(run)}
    />,
  );
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-app-restore-run'));
  });
  expect(screen.getByText('키가 아직 없어요')).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-app-restore-run'));
  });
  expect(screen.queryByText('키가 아직 없어요')).toBeNull();
  expect(screen.queryByText('cancelled')).toBeNull();
  expect(onCheckAgain).not.toHaveBeenCalled();
});

test('an injected in-app restore runs first and then storage is checked again', async () => {
  const onCheckAgain = jest.fn();
  const run = jest.fn(async () => {});
  await render(
    <StartupStoredDataRecoveryScreen
      reason="file-missing"
      code="c"
      onCheckAgain={onCheckAgain}
      restore={restore(run)}
    />,
  );
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-app-restore-run'));
  });
  expect(run).toHaveBeenCalledTimes(1);
  expect(onCheckAgain).toHaveBeenCalledTimes(1);
});

test('a failed in-app restore stays on the screen and says nothing changed', async () => {
  const onCheckAgain = jest.fn();
  await render(
    <StartupStoredDataRecoveryScreen
      reason="key-missing"
      code="c"
      onCheckAgain={onCheckAgain}
      restore={restore(async () => {
        throw new Error('x');
      })}
    />,
  );
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-app-restore-run'));
  });
  expect(onCheckAgain).not.toHaveBeenCalled();
  expect(screen.getByText(t('storageRecovery.restoreFailed'))).toBeTruthy();
});

test('without an in-app restore only the device restore guidance shows', async () => {
  await render(
    <StartupStoredDataRecoveryScreen
      reason="partial"
      code="c"
      onCheckAgain={jest.fn()}
    />,
  );
  expect(screen.queryByTestId('startup-stored-data-app-restore')).toBeNull();
  expect(screen.getByTestId('startup-stored-data-restore-guide')).toBeTruthy();
});

test('starting fresh asks in a system alert that VoiceOver reads and runs only on the destructive button', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const announce = spyOnAnnouncements();
  const onStartFresh = jest.fn(async () => {
    throw new Error('file appeared');
  });
  await render(
    <StartupStoredDataRecoveryScreen
      reason="file-missing"
      code="c"
      onCheckAgain={jest.fn()}
      onStartFresh={onStartFresh}
    />,
  );
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-start'));
  });
  expect(onStartFresh).not.toHaveBeenCalled();
  const [title, body, buttons, options] = alert.mock.calls[0]!;
  expect([title, body]).toEqual([
    t('storageRecovery.confirm.title'),
    t('storageRecovery.confirm.body'),
  ]);
  expect(buttons?.map(b => [b.text, b.style])).toEqual([
    [t('storageRecovery.cancel'), 'cancel'],
    [t('storageRecovery.confirm.action'), 'destructive'],
  ]);
  expect(options).toEqual({ cancelable: false });
  // Cancel has no handler: nothing runs.
  expect(buttons?.[0]?.onPress).toBeUndefined();
  await act(async () => {
    buttons?.[1]?.onPress?.();
  });
  expect(onStartFresh).toHaveBeenCalledTimes(1);
  expect(screen.getByText(t('storageRecovery.startFreshFailed'))).toBeTruthy();
  expect(announce).toHaveBeenCalledWith(t('storageRecovery.startFreshFailed'));
});

test('the Apple guide link has a hint and says so when it cannot open', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('x'));
  const announce = spyOnAnnouncements();
  await render(
    <StartupStoredDataRecoveryScreen
      reason="partial"
      code="c"
      onCheckAgain={jest.fn()}
    />,
  );
  const link = screen.getByTestId('startup-stored-data-restore-guide');
  expect(link.props.accessibilityHint).toBe(
    t('storageRecovery.restore.linkHint'),
  );
  await act(async () => {
    fireEvent.press(link);
  });
  expect(
    screen.getByText(t('storageRecovery.restore.linkFailed')),
  ).toBeTruthy();
  expect(announce).toHaveBeenCalledWith(
    t('storageRecovery.restore.linkFailed'),
  );
  // The warning is static text, not an alert that interrupts on open.
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a restore still being checked is not shown, so it never flickers away', async () => {
  const check = deferred<boolean>();
  const available = () => check.promise;
  await render(
    <StartupStoredDataRecoveryScreen
      reason="file-missing"
      code="c"
      onCheckAgain={jest.fn()}
      restore={{ ...restore(async () => {}), available }}
    />,
  );
  expect(screen.queryByTestId('startup-stored-data-app-restore')).toBeNull();
  await act(async () => check.resolve(true));
  expect(screen.getByTestId('startup-stored-data-app-restore')).toBeTruthy();
});

test('a running restore names its stage and asks to keep the app open', async () => {
  const announce = spyOnAnnouncements();
  let report!: (stage: 'download' | 'verify' | 'finish') => void;
  let pending: ReturnType<typeof deferred<void>>;
  const run = (onStage?: typeof report) => {
    report = onStage!;
    return pending.promise;
  };
  const props = { code: 'c', onCheckAgain: jest.fn(), restore: restore(run) };
  await render(
    <StartupStoredDataRecoveryScreen reason="file-missing" {...props} />,
  );
  const keepOpen = t('restore.progress.keepOpen');
  const progress = 'startup-stored-data-app-restore-progress';
  const button = screen.getByTestId('startup-stored-data-app-restore-run');
  for (const first of ['download', 'verify'] as const) {
    pending = deferred<void>();
    announce.mockClear();
    await act(async () => {
      fireEvent.press(button);
    });
    const stages = ['download', 'verify', 'finish'] as const;
    for (const stage of stages.slice(stages.indexOf(first))) {
      await act(async () => report(stage));
      await act(async () => report(stage));
      const text = t(restoreStageKeys[stage]);
      expect(screen.getByText(text)).toBeTruthy();
      expect(announce).toHaveBeenLastCalledWith(
        stage === first ? text + ' ' + keepOpen : text,
      );
    }
    expect(announce).toHaveBeenCalledTimes(first === 'download' ? 3 : 2);
    expect(screen.getByText(keepOpen)).toBeTruthy();
    await act(async () => pending.resolve());
    expect(screen.queryByTestId(progress)).toBeNull();
  }
});

test('the device restore copy says it restores the whole iPhone', () => {
  expect(t('storageRecovery.restore.title')).toBe(
    '2. iCloud 기기 백업으로 iPhone 복원',
  );
  expect(t('storageRecovery.warning')).toMatch(
    /^iPhone 전체를 복원하기 전에는/,
  );
});
