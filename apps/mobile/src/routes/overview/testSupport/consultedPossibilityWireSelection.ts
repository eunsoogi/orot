import { createAppleSelectionOption } from '../../../providers/selection/options';

/** Exercise the actual selection option mapping, with only native metadata substituted. */
export function consultedPossibilityWireSelection(
  cold: boolean,
  isCurrent: () => boolean,
) {
  const ready = createAppleSelectionOption('available', 8192, true);
  const { provider, modelId } = ready;
  const model = { providerId: provider.id, modelId };
  const sequence = cold
    ? [createAppleSelectionOption('available', 0, true)]
    : [];
  const selectedAi = jest.fn(async () => ({
    status: 'ready' as const,
    provider,
    modelId,
    option: sequence.shift() ?? ready,
    selection: model,
    recipient: 'on-device' as const,
    remoteProcessing: false as const,
    onDeviceSelectionWitness: { isCurrent, subscribe: () => () => {} },
  }));
  return { model, selectedAi };
}
