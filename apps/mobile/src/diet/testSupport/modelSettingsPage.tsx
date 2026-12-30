import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import type {
  ProviderSelectionOption,
  ProviderSelectionStore,
} from '../../providers/selection/types';

/** The one save button of the model settings. */
export const saveModels = 'provider-selection-confirm';

/** The whole model settings page: every feature with its saved model. */
export const openModelSettings = (
  options: readonly ProviderSelectionOption[],
  committed: () => void = () => undefined,
) =>
  render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      featureSections
      options={options}
      requirements={{ inputTypes: ['text'], toolCalling: true }}
      selectionStore={providerSelectionStore}
      onSelectionCommitted={committed}
    />,
  );

export const appleOption = createAppleSelectionOption('available', 4096);
export const pairOf = (option: ProviderSelectionOption) => ({
  providerId: option.provider.id,
  modelId: option.modelId,
});
/** Saves one model for each named feature, as an earlier version of the app left it. */
export async function saveModelsAs(
  option: ProviderSelectionOption,
  ...stores: readonly ProviderSelectionStore[]
) {
  for (const store of stores) await store.save(pairOf(option));
}

/** Every service that the open full text names as a recipient. */
export const namedRecipients = () =>
  screen
    .getAllByTestId('inference-disclosure-receives')
    .map(row => row.props.children[0].props.children as string);

export const settle = () =>
  act(async () => new Promise(resolve => setTimeout(resolve, 50)));

/** Chooses a model in one section, without saving it. */
export async function chooseModel(
  feature: 'calendar' | 'diet' | 'menu',
  option: ProviderSelectionOption,
  family: string,
) {
  const provider = feature + '-feature-model-provider';
  await waitFor(() =>
    expect(
      systemChoices(provider).some(
        choice => !choice.disabled && choice.label.startsWith(family),
      ),
    ).toBe(true),
  );
  await chooseSystemOption(
    provider,
    systemChoices(provider).find(choice => choice.label.startsWith(family))!
      .label,
  );
  await chooseSystemOption(
    feature + '-feature-model-model',
    option.displayName,
  );
}
