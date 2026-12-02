import { act, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { startupMigrationProgress } from '../../storage/startupMigrationProgress';
import { StartupLoadingScreen } from '../StartupLoadingScreen';

test('only the active upgrade adds an indeterminate accessible bar to the existing splash', async () => {
  const owner = startupMigrationProgress.begin();
  const other = () =>
    screen.getByTestId('startup-mark', { includeHiddenElements: true });
  const label = t('app.startup.migratingDatabase');
  const view = await render(<StartupLoadingScreen />);
  try {
    const mark = other();
    expect(screen.queryByRole('progressbar', { name: label })).toBeNull();
    await act(async () => owner.report(true));
    const bar = screen.getByRole('progressbar', { name: label });
    expect(bar).toBeVisible();
    expect(bar).toHaveProp('accessibilityState', { busy: true });
    expect(bar.props.accessibilityValue).toBeUndefined();
    expect(other()).toBe(mark);

    await act(async () => owner.retire());
    expect(screen.queryByRole('progressbar', { name: label })).toBeNull();
    expect(other()).toBe(mark);
  } finally {
    owner.retire();
    await view.unmount();
  }
});
