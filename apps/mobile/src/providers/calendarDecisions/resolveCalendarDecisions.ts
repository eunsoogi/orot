import type {
  ProviderSelection,
  ProviderSelectionStore,
} from '../selection/types';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { createCalendarDecisionsOption } from './calendarDecisionsAdapter';
import { isCalendarDecisionsSelection } from './calendarDecisionsIdentity';
import { readOpenAiDecisionsWitness } from './openAiDecisionsCatalog';

/** Resolve an inspected Calendar Decisions choice for the connected account.
 * The returned route rereads the saved choice before each request, so a
 * retained route never sends data to an obsolete saved destination. */
export async function resolveCalendarDecisions(
  selection: ProviderSelection,
  store: Pick<ProviderSelectionStore, 'load'>,
): Promise<SelectedAiResolution> {
  const account = await voiceSettingsStore.accountStatus();
  if (!account.connected || !isCalendarDecisionsSelection(selection))
    return { status: 'unavailable' };
  const catalogCurrent = await readOpenAiDecisionsWitness(account.revision);
  if (!catalogCurrent?.()) return { status: 'unavailable' };
  const option = createCalendarDecisionsOption(
    selection.modelId,
    account.revision,
    catalogCurrent,
  );
  if (option.availability.status !== 'available')
    return { status: 'unavailable' };
  const original = option.provider;
  const provider: typeof original = {
    ...original,
    async generate(request, execution) {
      const current = await store.load();
      if (
        !catalogCurrent() ||
        current?.providerId !== selection.providerId ||
        current.modelId !== selection.modelId
      ) {
        throw new Error('Calendar classification selection changed');
      }
      return original.generate(request, execution);
    },
  };
  return {
    status: 'ready',
    selection,
    option: { ...option, provider },
    provider,
    modelId: selection.modelId,
    recipient: 'OpenAI API',
    remoteProcessing: true,
  };
}
