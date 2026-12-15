import ProviderSelectionOptionCard from '../providers/selection/ProviderSelectionOptionCard';
import { unavailablePrivateCloudComputeVoiceOption } from '../providers/selection/unavailablePrivateCloudComputeVoiceOption';

/** Display-only: PCC has no Voice runtime and cannot be selected or saved. */
export function VoiceSettingsUnavailablePccOption() {
  return (
    <ProviderSelectionOptionCard
      option={unavailablePrivateCloudComputeVoiceOption()}
      requirements={{ inputTypes: ['text'] }}
      disabled
      selected={false}
      index={0}
      onPress={() => undefined}
    />
  );
}
