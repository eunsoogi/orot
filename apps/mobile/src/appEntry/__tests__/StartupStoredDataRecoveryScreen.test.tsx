import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
