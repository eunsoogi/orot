import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../../i18n';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import {
  create as visitCreate,
  fixture,
  Mounted,
} from './testSupport/overviewVisitContinuityFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

registerOverviewNativeSceneFixture();
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function Daily(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

/** The real store with only the state of its active conversation replaced. */
function starting(store: ConversationSessions) {
  let change: Partial<ConversationSession> = { modelSelectionPending: true };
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
const widgets = {
  async 'visit questions'() {
    const f = await fixture();
    const live = starting(f.store);
    return {
      live,
      button: visitCreate,
      failure: t('overview.artifact.error'),
      sent: f.prepare,
      view: <Mounted {...f.props} store={live.store} />,
      close: f.close,
    };
  },
  async 'daily summary'() {
    // The scene, its phase and its protection come from the visit fixture.
    const scene = await fixture();
    jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    const f = await dailyArtifactFixture();
    const live = starting(f.store);
    return {
      live,
      button: 'overview-artifact-daily-report-create',
      failure: t('dailyReport.overview.generationFailed'),
      sent: f.services.sendRagMessage,
      view: <Daily active store={live.store} services={f.services} />,
      close() {
        f.close();
        scene.close();
      },
    };
  },
  async 'disease possibility'() {
    const scene = await fixture();
    const f = await healthContextFixture();
    const { newStore, Screen } = await openFixture(f);
    const store = newStore();
    await store.attachExisting('selected', 0, now);
    const live = starting(store);
    const { send } = stockSender(f);
    return {
      live,
      button: 'overview-create-possibility',
      failure: t('overview.artifact.error'),
      sent: send,
      view: <Screen store={live.store} send={send} />,
      close() {
        store.dispose();
        f.close();
        scene.close();
      },
    };
  },
};
const settle = (ms = 100) =>
  act(async () => new Promise(resolve => setTimeout(resolve, ms)));

describe.each(Object.keys(widgets) as (keyof typeof widgets)[])('%s', name => {
  async function open() {
    const widget = await widgets[name]();
    const view = await render(widget.view);
    await settle();
    const button = () => screen.getByTestId(widget.button);
    const expectBusy = (busy: boolean) =>
      expect(button()).toHaveProp(
        'accessibilityState',
        expect.objectContaining({ busy, disabled: busy }),
      );
    // Nothing is known against a creation, so the action looks as usual.
    expectBusy(false);
    expect(screen.queryByTestId(`${widget.button}-blocked`)).toBeNull();
    await fireEvent.press(button());
    expectBusy(true);
    await fireEvent.press(button());
    await settle();
    expect(widget.sent).not.toHaveBeenCalled();
    return {
      ...widget,
      expectBusy,
      async finish() {
        await view.unmount();
        widget.close();
      },
    };
  }

  test('a press before the conversation is ready starts exactly one creation', async () => {
    const f = await open();
    try {
      await f.live.become({});
      await settle();
      expect(f.sent).toHaveBeenCalledTimes(1);
      await settle();
      expect(f.sent).toHaveBeenCalledTimes(1);
    } finally {
      await f.finish();
    }
  });

  test('a reason that becomes known after the press creates nothing', async () => {
    const f = await open();
    try {
      await f.live.become({ modelSelectionFailed: true });
      expect(screen.getByTestId(f.button)).toBeDisabled();
      expect(
        screen.getByText(t('overview.widget.blocked.model')),
      ).toBeVisible();
      await f.live.become({});
      await settle();
      expect(f.sent).not.toHaveBeenCalled();
      f.expectBusy(false);
    } finally {
      await f.finish();
    }
  });

  test('a conversation that is never ready ends the press with the failure line', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    const f = await open();
    try {
      await act(async () => jest.advanceTimersByTime(9_000));
      f.expectBusy(true);
      await act(async () => jest.advanceTimersByTime(1_000));
      await settle();
      f.expectBusy(false);
      expect(screen.getByText(f.failure)).toBeVisible();
      expect(f.sent).not.toHaveBeenCalled();
    } finally {
      await f.finish();
    }
  });
});
