import { act, render, screen, waitFor } from '@testing-library/react-native';
import { SettingsDietMenuAutoAnalysisSection } from '../../routes/SettingsDietMenuAutoAnalysisSection';
import { DietMenuAnalysisContext } from '../dietMenuAnalysisPorts';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';
import {
  consentTo,
  storeSwitchWithConsent,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { mealPhotoAdapters } from '../testSupport/mealPhotoAdapters';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

/** A lock can fall between the read of the switch and the read of its consent. */
test.each(['on', 'nothing'] as const)(
  'a lock between the two reads leaves the switch as it was with %s stored',
  async stored => {
    const f = await mealMenuPauseFixture();
    try {
      const { ports, input } = await f.agreedModel(
        mealPhotoAdapters['Claude API']!(),
      );
      if (stored === 'on')
        await storeSwitchWithConsent(f, await consentTo(f.consent, input));
      const before = await f.setting.read();
      const has = f.receipts.has;
      let locking = true;
      jest.spyOn(f.receipts, 'has').mockImplementation(async digest => {
        if (locking) {
          locking = false;
          f.leaveNow('lock');
        }
        if (!f.readable()) throw new Error('Protected data is unavailable.');
        return has(digest);
      });

      expect((await act(() => ports.check('registration'))).status).not.toBe(
        'disabled',
      );
      expect(await f.setting.read()).toEqual(before);
      await f.comeBack();
      expect((await ports.check('registration')).status).toBe('ready');

      locking = true;
      await render(
        <DietMenuAnalysisContext.Provider value={() => ports}>
          <SettingsDietMenuAutoAnalysisSection
            onOpenModelSettings={jest.fn()}
          />
        </DietMenuAnalysisContext.Provider>,
      );
      expect(screen.queryByText(/^꺼짐/)).toBeNull();
      await f.comeBack();
      await waitFor(() =>
        expect(screen.getByTestId('settings-diet-menu-auto-toggle')).toHaveProp(
          'value',
          true,
        ),
      );
      expect(await f.setting.read()).toEqual(before);
    } finally {
      f.end();
    }
  },
);
