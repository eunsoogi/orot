import { runLiveChange, type LiveChange } from './runLiveChange';
import { runLiveStoredSave, type LiveStoredSave } from './runLiveStoredSave';

/** A call that carries transcript lines is about the user's own words; any other
 * save keeps a stored original. */
export type LiveSave = LiveStoredSave &
  Partial<Pick<LiveChange, 'lines' | 'lookedUp' | 'change'>>;

type Input = Omit<Parameters<typeof runLiveStoredSave>[0], 'save'>;

export function runLiveSave({
  save,
  ...input
}: Input & { readonly save: LiveSave }) {
  const { lines, lookedUp, change, ...call } = save;
  if (lines)
    return runLiveChange({
      ...input,
      save: { ...call, lines, lookedUp, change },
    });
  change?.reached();
  return runLiveStoredSave({ ...input, save: call });
}
