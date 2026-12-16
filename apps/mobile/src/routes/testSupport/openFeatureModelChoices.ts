import { screen } from '@testing-library/react-native';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';

type Feature = 'conversation' | 'calendar' | 'voice' | 'diet';

/** Native menu selections are events, not hidden in-card rows. */
export async function openFeatureModelChoices(
  feature: Feature,
  provider?: string,
) {
  const key = feature + '-feature-model';
  if (provider) await chooseSystemOption(key + '-provider', provider);
  screen.getByTestId(key + '-model');
}
