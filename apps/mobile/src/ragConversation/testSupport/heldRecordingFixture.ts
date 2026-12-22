import { loadRecentSourceMaterial } from '../../routes/recentSourceReader';
import { pinRecordingTranscript } from '../recordingTranscriptPin';

/** Picks a recording as the composer does, and reports whether a provider
 * handoff still holds its read. */
export async function holdPickedRecording(id: string) {
  const row = (await loadRecentSourceMaterial()).find(item => item.id === id);
  const pin = row && (await pinRecordingTranscript(row));
  if (!pin) throw new Error('The synthetic recording cannot be picked.');
  let held = false;
  return {
    recordedAt: row.createdAt,
    held: () => held,
    hold: jest.fn(async () => {
      const witness = await pin.hold();
      if (!witness) return undefined;
      held = true;
      return {
        current: witness.current,
        dispose() {
          held = false;
          witness.dispose();
        },
      };
    }),
  };
}
