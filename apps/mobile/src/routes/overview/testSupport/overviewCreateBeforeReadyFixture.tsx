import { act } from '@testing-library/react-native';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import * as today from '../../../aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../../../i18n';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../../ragConversation/conversationSessionTypes';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import { now, openFixture, stockSender } from './overviewPossibilityFixture';
import {
  create as visitCreate,
  fixture,
  Mounted,
} from './overviewVisitContinuityFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from '../useOverviewDailyReportArtifact';

function Daily(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

/** The real store with only the state of its active conversation replaced. */
export function starting(
  store: ConversationSessions,
  change: Partial<ConversationSession>,
) {
  let shown: ReturnType<typeof store.getSnapshot> | undefined;
  let source: typeof shown;
  const listeners = new Set<() => void>();
  return {
    store: {
      ...store,
      getSnapshot() {
        const snapshot = store.getSnapshot();
        if (!shown || source !== snapshot) {
          source = snapshot;
          shown = {
            ...snapshot,
            sessions: snapshot.sessions.map(session =>
              session.id === snapshot.activeId
                ? { ...session, ...change }
                : session,
            ),
          };
        }
        return shown;
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        const stop = store.subscribe(listener);
        return () => {
          listeners.delete(listener);
          stop();
        };
      },
    } as ConversationSessions,
    become: (next: Partial<ConversationSession>) =>
      act(async () => {
        change = next;
        shown = undefined;
        listeners.forEach(listener => listener());
      }),
  };
}

/** Every production use of `OverviewArtifactCreateAction`. */
export const createWidgets = {
  async 'visit questions'(state: Partial<ConversationSession>) {
    const f = await fixture();
    const live = starting(f.store, state);
    return {
      live,
      button: visitCreate,
      failure: t('overview.widget.visit.failureUnknown'),
      sent: f.prepare,
      phase: f.phase,
      view: (active: boolean) => (
        <Mounted {...f.props} active={active} store={live.store} />
      ),
      close: f.close,
    };
  },
  async 'daily summary'(state: Partial<ConversationSession>) {
    // The scene, its phase and its protection come from the visit fixture.
    const scene = await fixture();
    jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    const f = await dailyArtifactFixture();
    const live = starting(f.store, state);
    return {
      live,
      button: 'overview-artifact-daily-report-create',
      // Its own stored read ends before the splash does.
      storedRead: true,
      failure: t('dailyReport.overview.generationFailed'),
      sent: f.services.sendRagMessage,
      phase: scene.phase,
      view: (active: boolean) => (
        <Daily active={active} store={live.store} services={f.services} />
      ),
      close() {
        f.close();
        scene.close();
      },
    };
  },
  async 'disease possibility'(state: Partial<ConversationSession>) {
    const scene = await fixture();
    const f = await healthContextFixture();
    const { newStore, Screen } = await openFixture(f);
    const store = newStore();
    await store.attachExisting('selected', 0, now);
    const live = starting(store, state);
    const { send } = stockSender(f);
    return {
      live,
      button: 'overview-create-possibility',
      failure: t('overview.artifact.error'),
      sent: send,
      phase: scene.phase,
      view: (active: boolean) => (
        <Screen active={active} store={live.store} send={send} />
      ),
      close() {
        store.dispose();
        f.close();
        scene.close();
      },
    };
  },
};
