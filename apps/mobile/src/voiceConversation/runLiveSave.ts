import { runLiveSpokenSave, type LiveSpokenSave } from './runLiveSpokenSave';
import { runLiveStoredSave, type LiveStoredSave } from './runLiveStoredSave';

/** A save that carries transcript lines keeps the user's own words; any other
 * save keeps a stored original. */
export type LiveSave = LiveStoredSave & Partial<Pick<LiveSpokenSave, 'lines'>>;

type Input = Omit<Parameters<typeof runLiveStoredSave>[0], 'save'>;

export function runLiveSave({
  save,
  ...input
}: Input & { readonly save: LiveSave }) {
  const { lines, ...call } = save;
  return lines
    ? runLiveSpokenSave({ ...input, save: { ...call, lines } })
    : runLiveStoredSave({ ...input, save: call });
}
