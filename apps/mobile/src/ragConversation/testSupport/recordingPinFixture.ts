import { currentRecordingProtection } from '../conversationRecordingPickerPage';

// Hook tests isolate native storage. The guarded SQLite suite exercises the real pin.
export async function pinRecordingTranscript() {
  let live = true;
  const current = () => live;
  return {
    current,
    retire: () => {
      live = false;
    },
    check: async () => (await currentRecordingProtection()) === true && live,
  };
}
