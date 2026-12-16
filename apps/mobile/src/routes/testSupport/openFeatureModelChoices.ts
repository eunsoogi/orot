import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';

type Feature = 'conversation' | 'calendar' | 'voice' | 'diet';

/** Drive the same selector tap that opens the model choices on the real Settings route. */
export async function openFeatureModelChoices(
  feature: Feature,
  provider?: string,
) {
  const key = feature + '-feature-model';
  if (provider) {
    const selectProvider = () => screen.getByTestId(key + '-provider');
    await waitFor(() => expect(selectProvider()).toBeEnabled());
    await fireEvent.press(selectProvider());
    await fireEvent.press(
      await within(screen.getByTestId(key + '-provider-choices')).findByText(
        provider,
      ),
    );
  }
  const selectModel = () => screen.getByTestId(key + '-model');
  await waitFor(() => expect(selectModel()).toBeEnabled());
  if (!screen.queryByTestId(key + '-model-choices'))
    await fireEvent.press(selectModel());
}
