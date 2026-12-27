import type { SqlDatabase } from '@orot/storage';
import { savedHistoryTranscript } from '../../../ragConversation/conversationSavedHistoryDisplay';
import { currentConversationMessages } from '../../../ragConversation/currentConversationMessages';
import type { ConversationSessionOptions } from '../../../ragConversation/conversationSessionTypes';
import { entryIntentSender } from '../../../ragConversation/entryIntentSender';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import type { ConversationSessionOptionInput } from '../conversationSessionOptionInput';
import { createConversationSessionOptions } from '../conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { localData } from './featureServiceFixtures';
import {
  fileTurnText,
  selectedFileTurn,
  syntheticFiles,
  type SyntheticFile,
} from './selectedFileTurnFixture';
import type { FileTurnModel } from './selectedFileTurnModels';

export const fileQuestion = 'How many items are in the note?';
export const fileClaim = 'The note lists 37 items.';
/** The workflow adds this line to every answer that cites a personal record. */
export const fileAnswer =
  fileClaim + '\n\n원문 기록 당시의 내용을 바탕으로 한 답변이에요.';

/** One app launch over this database, with the app's own session options. */
export async function launchFileConversation(
  kind: FileTurnModel,
  database: SqlDatabase,
  {
    session: added,
    ...hooks
  }: Parameters<typeof selectedFileTurn>[2] & {
    /** Session options of the app that the note itself does not need. */
    session?: () => Partial<ConversationSessionOptionInput>;
  } = {},
  /** Local readers of this database that the note itself does not need. */
  sources: Partial<AiFeatureLocalData> = {},
) {
  const storage = createConversationArtifactStorage(database);
  const registry = hooks.registry ?? new LocalEvidenceReferenceRegistry();
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    ...sources,
    openConversationArtifactStorage: async () => storage,
    conversationArtifactDiscovery: async () =>
      createConversationArtifactDiscovery({
        database,
        storage,
        registry,
        data,
      }),
  };
  let options: ConversationSessionOptions = {};
  const turn = selectedFileTurn(kind, data, {
    ...hooks,
    sessionOptions: selected =>
      (options = createConversationSessionOptions({
        loadLocalData: async () => data,
        registry,
        selectedAi: async () => selected,
        ...added?.(),
      })),
  });
  turn.allow();
  await turn.store.synchronizeModel();
  const session = () => {
    const { activeId, sessions } = turn.store.getSnapshot();
    return sessions.find(item => item.id === activeId)!;
  };
  return {
    ...turn,
    storage,
    data,
    /** The app's own session options, for a second store over this launch. */
    options,
    session,
    /** The composer's send of a question without a file, or a tap on a
     * question that the app suggests. */
    async askText(
      question: string,
      origin: 'composer' | 'shortcut' = 'composer',
    ) {
      const { store, service } = turn;
      const { activeId } = store.getSnapshot();
      store.setDraft(activeId, question);
      await store.send(
        activeId,
        entryIntentSender(store, activeId, service, origin),
      );
    },
    /** What the transcript shows, saved rows first. */
    shown: () =>
      savedHistoryTranscript(
        session().savedHistoryDisplay ?? [],
        currentConversationMessages(session()),
      ),
  };
}
export type FileConversation = Awaited<
  ReturnType<typeof launchFileConversation>
>;

/** The visible text of every row. */
export const visibleRows = (app: FileConversation) =>
  app.shown().map(({ role, content }) => ({ role, content }));
/** Everything a saved turn must never contain or send again. */
export const fileSecrets = (file: SyntheticFile) => [
  fileTurnText,
  syntheticFiles[file].base64,
  syntheticFiles[file].receipt.id,
  'a'.repeat(64),
];

/** Every row of every table, to look for text that must not be stored. */
export async function storedRows(database: SqlDatabase) {
  const tables = await database.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const rows = [];
  for (const { name } of tables.rows)
    rows.push((await database.execute(`SELECT * FROM "${name}"`)).rows);
  return JSON.stringify(rows);
}
