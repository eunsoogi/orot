import { screen } from '@testing-library/react-native';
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
      confirmation(): Promise<void>;
      setLease(lease: { id: string; version: number } | undefined): void;
    },
  ) => Promise<void>,
) {
  const original = await storedSaveOriginal(tool);
  const { store, show, setLease } = displayedOriginal(original);
  const { enum: targets } =
    generatedSaveDeclaration(tool)!.parameters.properties.target;
  try {
    await openLiveSaveCall(
      {
        store,
        data: { openConversationArtifactStorage: async () => original.storage },
      },
      call =>
        run({
          ...call,
          original,
          show,
          setLease,
          ask: challenge => call.ask(tool, { target: targets[0] }, challenge),
          async confirmation() {
            expect(await screen.findByTestId('voice-action-save')).toBeTruthy();
            expect(await original.saved()).toEqual([]);
          },
        }),
    );
  } finally {
    original.close();
  }
}
