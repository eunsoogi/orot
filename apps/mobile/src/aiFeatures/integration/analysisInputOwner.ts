import type { SelectedAiResolution } from './provider';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';

type Ready = Extract<SelectedAiResolution, { status: 'ready' }>;
type AnalysisOwner = {
  selected: Ready;
  current(): boolean;
  confirm(): Promise<boolean>;
};
// Text progress wrappers have no image port, and are not the platform's local
// provider instance. Only the exact selection issued below can consult its
// original adapter. Neither a copy nor a matching provider ID transfers it.
const analysisOwners = new WeakMap<Ready, AnalysisOwner>();

export function analysisInputOwner(selected: Ready): AnalysisOwner {
  return (
    analysisOwners.get(selected) ?? {
      selected,
      current: () => true,
      confirm: async () => true,
    }
  );
}

export function observedSelection(
  selected: Ready,
  provider: Ready['provider'],
  expected: RagConversationObserver['expectedConversationModel'],
): Ready {
  const observed = {
    ...selected,
    provider,
    option: { ...selected.option, provider },
  };
  const { option, selection, modelId, provider: original } = selected;
  const providerId = original.id;
  const observedOption = observed.option;
  const current = () =>
    observed.provider === provider &&
    observed.option === observedOption &&
    observedOption.provider === provider &&
    selected.option === option &&
    selected.provider === original &&
    original === option.provider &&
    provider.id === providerId &&
    original.id === providerId &&
    selection.providerId === providerId &&
    selection.modelId === modelId &&
    observed.selection === selection &&
    selected.selection === selection &&
    observed.modelId === modelId &&
    selected.modelId === modelId &&
    observedOption.modelId === modelId &&
    option.modelId === modelId &&
    observedOption.privacyBoundary === option.privacyBoundary &&
    observedOption.availability.status === 'available' &&
    observed.remoteProcessing === selected.remoteProcessing &&
    observed.recipient === selected.recipient &&
    observed.onDeviceSelectionWitness === selected.onDeviceSelectionWitness &&
    expected?.isCurrent?.() !== false;
  analysisOwners.set(observed, {
    selected,
    current,
    async confirm() {
      return (
        current() &&
        (!expected?.isDurablyCurrent || (await expected.isDurablyCurrent())) &&
        current()
      );
    },
  });
  return observed;
}

/** A resumed report runs through a new guarded provider, so its selection is a
 * new object. Keep the original adapter selection that the paused report had. */
export function resumedSelection(
  paused: Ready,
  provider: Ready['provider'],
): Ready {
  const original = analysisInputOwner(paused);
  const resumed = observedSelection(paused, provider, undefined);
  const guarded = analysisInputOwner(resumed);
  const current = () => original.current() && guarded.current();
  analysisOwners.set(resumed, {
    selected: original.selected,
    current,
    confirm: async () => current() && (await original.confirm()) && current(),
  });
  return resumed;
}

/** Whether both selections stand for the same resolved adapter selection. */
export const sameAnalysisInput = (a: Ready, b: Ready) =>
  analysisInputOwner(a).selected === analysisInputOwner(b).selected;
