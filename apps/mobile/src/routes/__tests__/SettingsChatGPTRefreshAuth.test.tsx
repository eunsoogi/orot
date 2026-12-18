import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockSettingsCatalog';
import { providerFailure } from '@orot/model-runtime';
import { NavigationContext } from '@react-navigation/native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { providerSelectionText } from '../../providers/selection/text';
import { systemChoices } from '../../layout/testSupport/systemSelectionTestSupport';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';

jest.mock('@react-navigation/native', () =>
  require('../../../test-support/navigationMock').navigationContextMock(),
);

const declined = () =>
  providerFailure({
    code: 'authentication_required',
    message: 'Synthetic remote content.',
    retryable: false,
  });

test.each([false, true])(
  'explicit ChatGPT catalog auth loss %s blur does not prompt from a passive read or stale screen',
  async blur => {
    const { route, listModels, selectionStore } = settingsCatalogFixture();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest
      .mocked(voiceSettingsStore.accountStatus)
      .mockRejectedValue(new Error('Synthetic passive failure.'));
    let top = true;
    const blurs = new Set<() => void>();
    const navigation = {
      isFocused: () => top,
      addListener: (name: string, listener: () => void) => {
        if (name !== 'blur') return () => {};
        blurs.add(listener);
        return () => blurs.delete(listener);
      },
    };
    let finish!: (value: ReturnType<typeof declined>) => void;
    listModels.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    const view = await render(
      <NavigationContext.Provider value={navigation as never}>
        {route()}
      </NavigationContext.Provider>,
    );
    try {
      await waitFor(() =>
        expect(voiceSettingsStore.accountStatus).toHaveBeenCalled(),
      );
      expect(alert).not.toHaveBeenCalled();
      expect(listModels).not.toHaveBeenCalled();
      await openFeatureModelChoices('conversation', 'ChatGPT');
      const refresh = await screen.findByTestId(
        'settings-provider-load-models',
      );
      await waitFor(() => expect(refresh).toBeEnabled());
      const press = fireEvent.press(refresh);
      await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
      if (blur)
        await act(() => {
          top = false;
          for (const listener of blurs) listener();
          top = true;
        });
      await act(() => finish(declined()));
      await press;
      // A response from a retired screen cannot change the current account.
      await waitFor(() => {
        const action = screen.queryByTestId('settings-provider-load-models');
        if (blur) expect(action).toBeEnabled();
        else expect(action).toBeNull();
      });
      expect(
        systemChoices('conversation-feature-model-provider').map(
          choice => choice.label,
        ),
      ).toContain('ChatGPT');
      expect(
        screen.queryByText(providerSelectionText.chatGPTModelsUnavailable),
      ).toBeNull();
      if (blur) expect(alert).not.toHaveBeenCalled();
      else {
        expect(alert).toHaveBeenCalledTimes(1);
        expect(alert).toHaveBeenCalledWith(
          providerSelectionText.chatGPTReauthorize,
          providerSelectionText.chatGPTAccountSignedOut,
        );
      }
      expect(selectionStore.save).not.toHaveBeenCalled();
      expect(listModels).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      alert.mockRestore();
    }
  },
);
