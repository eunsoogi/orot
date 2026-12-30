import { runLiveChange, type LiveChange } from './runLiveChange';
import { runLiveStoredSave, type LiveStoredSave } from './runLiveStoredSave';

/** A call that carries transcript lines is about the user's own words; any other
 * save keeps a stored original. */
export type LiveSave = LiveStoredSave &
  Partial<Pick<LiveChange, 'lines' | 'lookedUp'>>;

type Input = Omit<Parameters<typeof runLiveStoredSave>[0], 'save'>;

export function runLiveSave({
  save,
  ...input
}: Input & { readonly save: LiveSave }) {
  const { lines, lookedUp, ...call } = save;
  return lines
    ? runLiveChange({ ...input, save: { ...call, lines, lookedUp } })
    : runLiveStoredSave({ ...input, save: call });
}
