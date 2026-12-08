import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Linking } from 'react-native';
import { t } from '../../i18n';
import { StartupStoredDataRecoveryScreen } from '../StartupStoredDataRecoveryScreen';
import { availableStoredDataRestore } from '../storedDataRestore';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);

// Stand-in copy: the in-app restore (#3237) supplies its own keys.
const restore = (run: () => Promise<void>) => ({
  title: 'storageRecovery.restore.title' as const,
  body: 'storageRecovery.restore.body' as const,
  action: 'storageRecovery.restore.link' as const,
  run,
});

test('no in-app restore is connected yet', () => {
  expect(availableStoredDataRestore()).toBeUndefined();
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
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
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
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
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
