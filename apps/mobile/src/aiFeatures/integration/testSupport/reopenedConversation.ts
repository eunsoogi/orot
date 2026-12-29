import { waitFor } from '@testing-library/react-native';
import { createArchivedCitationService } from '../archivedCitationService';
import type { viewConversation } from './viewAnswerFixture';

type Conversation = Awaited<ReturnType<typeof viewConversation>>;
type App = Awaited<ReturnType<Conversation['launch']>>;

/** The saved turn of the newest answer, which a later launch shows again. */
export const newestTurn = (app: App) => app.shown().at(-1)!.retainedTurnId!;

/** Closes the app and starts it again over the same database. Every reader,
 * registry and storage is new, and the saved answers are shown again. */
export async function reopenedConversation(
  conversation: Conversation,
  closed: App,
  turnIds: readonly string[],
) {
  closed.store.dispose();
  const app = await conversation.launch();
  const archive = createArchivedCitationService(async () => app.data);
  const answer = (turnId: string) =>
    app.shown().find(row => row.archivedCitationTarget?.turnId === turnId);
  await waitFor(() =>
    expect(turnIds.filter(turnId => !answer(turnId))).toEqual([]),
  );
  const { signal } = new AbortController();
  /** The two steps of a press on the first source: the link, then its screen. */
  const open = async (turnId: string) => {
    const row = answer(turnId)!;
    const [citation] = row.savedCitations!;
    const link = await archive.resolve(
      row.archivedCitationTarget!,
      citation!.ordinal,
      signal,
      citation!.kind,
    );
    if (link?.kind !== 'detail') throw new Error('The link did not open.');
    const { owner, reference } = link;
    return { reference, read: await archive.read(owner, reference, signal) };
  };
  return {
    app,
    archive,
    answer,
    open,
    /** What the press shows: the content, or why there is none. */
    async press(turnId: string) {
      const { read } = await open(turnId);
      return read.status === 'available'
        ? JSON.stringify(read.document)
        : read.status;
    },
  };
}
