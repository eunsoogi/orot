import { liveModel } from './liveVoicePreferences';
import { VoiceModelOption } from './VoiceModelOption';
import { voiceModels } from './voiceModels';

type VoiceModelChoice = (typeof voiceModels)[number];

/** Present the same known models for the local or verified-account group. */
export function VoiceModelChoices({
  mode,
  catalogIds,
  showSavedLive,
  model,
  speechSelected,
  busy,
  apiSelectable,
  onChoose,
}: {
  readonly mode: VoiceModelChoice['mode'];
  readonly catalogIds: readonly string[];
  readonly showSavedLive: boolean;
  readonly model: string;
  readonly speechSelected: boolean;
  readonly busy: boolean;
  readonly apiSelectable: boolean;
  readonly onChoose: (mode: VoiceModelChoice['mode'], id: string) => void;
}) {
  return voiceModels
    .filter(
      item =>
        item.mode === mode &&
        (item.mode === 'local' ||
          catalogIds.includes(item.id) ||
          (showSavedLive && item.id === liveModel)),
    )
    .map(item => (
      <VoiceModelOption
        key={item.id}
        item={item}
        selected={
          model === item.id && (item.mode === 'local' || speechSelected)
        }
        disabled={busy || (item.mode === 'openai-api' && !apiSelectable)}
        onPress={() => onChoose(item.mode, item.id)}
      />
    ));
}
