/** The Conversation screen over real storage with several stored conversations.
 * Models are synthetic and nothing leaves the test. */
import { render } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { useOverviewDailyReportArtifact } from '../../routes/overview/useOverviewDailyReportArtifact';
import { ConversationReportTask } from '../../aiFeatures/integration/ConversationReportTask';
import { ConversationSourcePresentationScopes } from '../../aiFeatures/integration/ConversationSourcePresentationScopes';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { createConversationSessionOptions } from '../../aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { signal } from '../../storage/testSupport/joinedConversationFixture';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { ArchivedConversationVisitQuestions } from '../ArchivedConversationVisitQuestions';
import { ConversationScreen } from '../ConversationScreen';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationSessions } from '../conversationSessions';
import type { ConversationSessionOptions } from '../conversationSessionTypes';
import { plan, selectionOf } from './seedPreviousConversationArchive';

export const onDevice = apple;
export const cloud = plan;
type Option = typeof apple;

export const selectModel = (
  storage: ReturnType<typeof createConversationArtifactStorage>,
  option: Option,
  id: string,
  at: string,
) => storage.continuousSession(selectionOf(option), id, at, signal);

export function joinedScreen(
  database: SqlDatabase,
  first: Option = onDevice,
  coldResume?: ConversationSessionOptions['coldResume'],
  /** Draws stored report cards as the app does. */
  reports?: AiFeatureServices,
  /** Starts a generation and draws the live card of its reply. */
  visits?: {
    readonly prepare: ConversationScreenProps['prepareVisitQuestions'];
    readonly renderLive: ConversationScreenProps['renderVisitQuestions'];
  },
) {
  const storage = createConversationArtifactStorage(database);
  let option = first;
  let store!: ConversationSessions;
  const pageStarts: boolean[] = [];
  const observed = {
    ...storage,
    listJoinedTimeline: (
      ...args: Parameters<typeof storage.listJoinedTimeline>
    ) => {
      pageStarts.push(args[0] === undefined);
      return storage.listJoinedTimeline(...args);
    },
  };
  const options = createConversationSessionOptions({
    loadLocalData: async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => observed,
    }),
    selectedAi: async () => ({
      status: 'ready' as const,
      selection: selectionOf(option),
      provider: option.provider,
      modelId: option.modelId,
      option,
      recipient: 'Synthetic recipient',
      remoteProcessing: option === cloud,
    }),
    registry: new LocalEvidenceReferenceRegistry(),
    coldResume,
  });
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async () => ({
    status: 'answer',
    answer: 'Synthetic new reply',
    citations: [],
  }));
  let current = true;
  const route = Object.assign(() => current, {
    route: { isCurrent: () => current, subscribe: () => () => {} },
  });
  let glance = false;
  function DailySummaryOfToday({ services }: { services: AiFeatureServices }) {
    return (
      useOverviewDailyReportArtifact({ active: true, store, services }) ?? null
    );
  }
  function Probe() {
    store = useConversationSessions();
    return (
      <ConversationScreen
        key={glance ? 'overview' : 'conversation'}
        overviewContent={
          glance && reports ? (
            <DailySummaryOfToday services={reports} />
          ) : undefined
        }
        isEntryCurrent={route}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={send}
        prepareVisitQuestions={visits?.prepare}
        renderVisitQuestions={(message, sessionId, owner, onRegenerate) =>
          message.visitQuestions ? (
            visits?.renderLive?.(message, sessionId, owner, onRegenerate)
          ) : (
            <ArchivedConversationVisitQuestions
              {...{ message, sessionId, theme, onRegenerate }}
              store={owner}
              visible={route}
            />
          )
        }
        renderStoredReportTask={
          reports &&
          ((card, onChat, onTaskIdentity, onTaskResult) => (
            <ConversationReportTask
              {...{ card, onChat, onTaskIdentity, onTaskResult }}
              services={reports}
              onBack={jest.fn()}
              onOpenSource={jest.fn()}
            />
          ))
        }
      />
    );
  }
  // Every call makes new elements, so that a rerender reaches the screen.
  const screen = () => (
    <ConversationSessionsProvider options={options}>
      {reports ? (
        <ConversationSourcePresentationScopes
          services={reports}
          onOpenSource={jest.fn()}
        >
          <Probe />
        </ConversationSourcePresentationScopes>
      ) : (
        <Probe />
      )}
    </ConversationSessionsProvider>
  );
  return {
    storage,
    options,
    send,
    /** Which reads began at the newest entry. A page is read and proved. */
    pageStarts,
    store: () => store,
    leave: (value: boolean) => {
      current = !value;
    },
    /** Shows the At a Glance tab, or the Conversation screen again. */
    atAGlance(value: boolean) {
      glance = value;
    },
    use(next: Option) {
      option = next;
    },
    mount: () => render(screen()),
    screen,
  };
}

/** The conversation that a stored row belongs to. */
export async function ownerOf(database: SqlDatabase, table: string) {
  const { rows } = await database.execute(
    `SELECT session_id FROM ${table} ORDER BY rowid DESC LIMIT 1`,
  );
  return rows[0]?.session_id;
}
