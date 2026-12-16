import { act, render, screen } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { healthKit } from '../../healthkit';
import { t } from '../../i18n';
import { SettingsHealthConnectionSection } from '../SettingsHealthConnectionSection';
import { installOverviewNativeSceneFixture } from '../overview/testSupport/overviewNativeSceneFixture';

test.each(['settled', 'inactive', 'background', 'lock'] as const)(
  'only unfinished Health availability resumes after %s, without requesting access',
  async edge => {
    const app = captureDisplayTransitions();
    const native = installOverviewNativeSceneFixture();
    const first =
      Promise.withResolvers<
        Awaited<ReturnType<typeof healthKit.getAvailability>>
      >();
    const read = jest
      .spyOn(healthKit, 'getAvailability')
      .mockResolvedValue({ status: 'available' });
    if (edge !== 'settled') read.mockReturnValueOnce(first.promise);
    try {
      const view = await render(<SettingsHealthConnectionSection />);
      const label = t('settings.healthData.connectionAvailable');
      expect(read).toHaveBeenCalledTimes(1);
      if (edge !== 'settled') {
        await act(async () => (edge === 'lock' ? app.lock() : app.move(edge)));
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () =>
          edge === 'lock' ? app.unlock() : app.move('active'),
        );
        expect(read).toHaveBeenCalledTimes(2);
        await act(async () => first.reject(new Error('superseded')));
      }
      const line = await screen.findByText(label);
      await exerciseDisplayTransitions(app, () => {
        expect(screen.getByText(label)).toBe(line);
        expect(line).toBeVisible();
        expect(read).toHaveBeenCalledTimes(edge === 'settled' ? 1 : 2);
      });
      await view.unmount();
    } finally {
      app.restore();
      native.restore();
      read.mockRestore();
    }
  },
);
