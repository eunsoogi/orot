import { act, render, screen } from '@testing-library/react-native';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationArtifactDiscovery } from '../../../aiFeatures/integration/conversationArtifactDiscovery';
import { createConversationSessionOptions } from '../../../aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { ArchivedConversationVisitQuestions } from '../../../ragConversation/ArchivedConversationVisitQuestions';
import { ConversationMessage } from '../../../ragConversation/ConversationMessage';
import { savedHistoryTranscript } from '../../../ragConversation/conversationSavedHistoryDisplay';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { openLocalStorage } from '../../../storage/secureDatabase';
import { withUnownedBookmarkCatalogFixture } from '../../../storage/testSupport/unownedBookmarkCatalogFixture';
import { visitCard } from './overviewVisitCardAssertions';
import type { pressCreateVisitQuestions } from './overviewVisitReplyScene';

type Scene = Parameters<
  NonNullable<Parameters<typeof pressCreateVisitQuestions>[0]['afterCreate']>
>[0];

/** Reopens the kept conversation as a new launch does: a new store and
 * registry, with only the database carried over. At a Glance shows the saved
 * questions, and Conversation shows the new ones from its history. The calling
 * test mocks the two storage modules that this helper points at the scene. */
export async function expectVisitAfterRestart(
  { f, storage, loadLocalData, mount, leave }: Scene,
  expected: {
    readonly home: readonly string[];
    readonly conversation: readonly string[];
    /** Retained answers that must not appear as unchecked Home questions after a cold launch. */
    readonly homeAbsent?: readonly string[];
    /** While the reopened answer is mounted, with its read-only card below. */
    readonly whileShown?: () => Promise<unknown>;
  },
) {
  await leave();
  for (const text of [...expected.home, ...expected.conversation])
    expect(screen.queryByText(text)).toBeNull();
  jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
    ...withUnownedBookmarkCatalogFixture(storage),
    isCurrentDatabase: () => true,
  });
  jest.mocked(openLocalStorage).mockResolvedValue(f.records as never);
  const registry = new LocalEvidenceReferenceRegistry();
  const data = {
    ...(await loadLocalData()),
    openConversationArtifactStorage: async () => storage,
  };
  const store = createConversationSessions(
    createConversationSessionOptions({
      registry,
      loadLocalData: async () => ({
        ...data,
        conversationArtifactDiscovery: async owner =>
          createConversationArtifactDiscovery({
            database: f.database,
            storage,
            registry: owner,
            data,
          }),
      }),
      loadSavedVisitQuestions: appointmentId =>
        loadSavedVisitQuestionState({
          appointmentId,
          records: f.records,
          sourceReader: data.repository,
          readHealthContext: f.read,
          registry,
        }),
    }),
  );
  const [session] = (await storage.listSessions()).items;
  const card = await mount(store);
  await act(async () => {
    await store.attachExisting(session!.id, session!.version, now);
  });
  for (const text of expected.home) await visitCard.saved(text);
  for (const text of expected.homeAbsent ?? [])
    expect(
      screen.queryByText(text, { includeHiddenElements: true }),
    ).toBeNull();
  expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();
  await card.unmount();

  const { sessions, activeId } = store.getSnapshot();
  const restored = sessions.find(item => item.id === activeId)!;
  const history = await render(
    <ConversationMessage
      message={savedHistoryTranscript(
        restored.savedHistoryDisplay!,
        restored.messages,
      ).at(-1)!}
      onOpenSource={() => undefined}
      onLinkError={() => undefined}
      renderVisitQuestions={message => (
        <ArchivedConversationVisitQuestions
          message={message}
          sessionId={restored.id}
          store={store}
          theme={theme}
        />
      )}
    />,
  );
  for (const text of expected.conversation)
    expect(await screen.findByText(text)).toBeVisible();
  await expected.whileShown?.();
  await history.unmount();
  store.dispose();
}
