import { openLiveSaveCall, type LiveSaveCall } from './openLiveSaveCall';
import {
  generatedSaveDeclaration,
  type GeneratedSaveToolId,
} from '../../conversationTools/generatedSaveDeclarations';
import {
  displayedOriginal,
  storedSaveOriginal,
  type StoredSaveOriginal,
} from '../../storage/testSupport/storedSaveOriginals';

/** A call over a conversation that shows the stored original of one save. */
export async function liveStoredSaveCall(
  tool: GeneratedSaveToolId,
  run: (
    call: Omit<LiveSaveCall, 'ask' | 'say'> & {
      readonly original: StoredSaveOriginal;
      show(messages: StoredSaveOriginal['messages']): void;
      ask(challenge: string): Promise<void>;
      /** What the text of the call says about each save. */
      readonly noted: ('kept' | 'failed')[];
      setLease(lease: { id: string; version: number } | undefined): void;
    },
  ) => Promise<void>,
) {
  const original = await storedSaveOriginal(tool);
  const { store, show, setLease } = displayedOriginal(original);
  const noted: ('kept' | 'failed')[] = [];
  const { enum: targets } =
    generatedSaveDeclaration(tool)!.parameters.properties.target;
  try {
    await openLiveSaveCall(
      {
        store,
        data: {
          openConversationArtifactStorage: async () => original.storage,
          async recordKeptMemory(_, memoryId) {
            noted.push(memoryId === undefined ? 'failed' : 'kept');
          },
        },
      },
      call =>
        run({
          ...call,
          original,
          noted,
          show,
          setLease,
          ask: challenge => call.ask(tool, { target: targets[0] }, challenge),
        }),
    );
  } finally {
    original.close();
  }
}
