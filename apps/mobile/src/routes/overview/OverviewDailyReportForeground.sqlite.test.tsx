import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');
// This test exercises actual React layout/accessibility predicates, not UIKit pixels.
jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface:
      jest.requireActual('react-native').View,
  }),
);

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('Daily return does not reread the settled strict report but true lock withdraws it', async () => {
  const fixture = await dailyArtifactFixture();
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  let phase: 'active' | 'background' = 'active';
  let available = true;
  const notify = (event: ConversationExecutionEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => phase,
    protectedDataAvailable: async () => available,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const feature = fixture.services.dailyReport!;
  const readSavedReport = feature.lookup.bind(feature);
  const lookup = jest.spyOn(feature, 'lookup');
  let owns = true;
  const ownerChanges = new Set<() => void>();
  const ownership = {
    isCurrent: () => owns,
    subscribe(listener: () => void) {
      ownerChanges.add(listener);
      return () => {
        ownerChanges.delete(listener);
      };
    },
  };
  const dashboard = (active: boolean) => (
    <Mounted
      active={active}
      ownership={ownership}
      store={fixture.store}
      services={fixture.services}
    />
  );
  const view = await render(dashboard(true));
  const body = 'overview-artifact-daily-report-body';
  const create = 'overview-artifact-daily-report-create';
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    const empty = t('overview.artifact.dailyEmpty');
    const loading = t('overview.artifact.loading');
    const hidden = { includeHiddenElements: true };
    expect(screen.getByText(empty)).toBeVisible();
    const emptyReads = lookup.mock.calls.length;
    expect(emptyReads).toBeGreaterThan(0);
    await act(async () => {
      phase = 'background';
      notify({ kind: 'phase' });
      app.move('background');
    });
    await act(async () => app.move('active'));
    expect(screen.getByText(empty, hidden)).toBeTruthy();
    expect(screen.queryByText(loading, hidden)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(emptyReads);
    await act(async () => {
      phase = 'active';
      notify({ kind: 'foreground' });
    });
    expect(screen.getByText(empty)).toBeVisible();
    expect(lookup).toHaveBeenCalledTimes(emptyReads);

    await fireEvent.press(screen.getByTestId(create));
    expect(await screen.findByTestId(body)).toBeVisible();
    const initial = lookup.mock.calls.length;
    expect(initial).toBeGreaterThan(0);
    for (const order of ['native-first', 'react-first'] as const) {
      await act(async () => {
        phase = 'background';
        notify({ kind: 'phase' });
        app.move('background');
      });
      await act(async () => {
        if (order === 'native-first') {
          phase = 'active';
          notify({ kind: 'foreground' });
        }
        app.move('active');
      });
      if (order === 'react-first') {
        expect(screen.getByTestId(body, hidden)).toBeTruthy();
        expect(screen.queryByTestId(body)).toBeNull();
        expect(screen.queryByText(loading, hidden)).toBeNull();
        expect(lookup).toHaveBeenCalledTimes(initial);
        await act(async () => {
          phase = 'active';
          notify({ kind: 'foreground' });
        });
      }
      expect(await screen.findByTestId(body)).toBeVisible();
      expect(lookup).toHaveBeenCalledTimes(initial);
    }
    const surface = 'overview-daily-snapshot-surface';
    const original = screen.getByTestId(surface);
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    lookup.mockImplementationOnce(async (...args) => {
      await held;
      return readSavedReport(...args);
    });
    try {
      await fireEvent(original, 'localized', 17);
      await waitFor(() => expect(lookup).toHaveBeenCalledTimes(initial + 1));
      expect(screen.queryByTestId(surface, hidden)).toBeNull();
      expect(screen.queryByTestId(body, hidden)).toBeNull();
    } finally {
      await act(async () => release());
    }
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(screen.getByTestId(surface)).not.toBe(original);

    await act(async () => {
      available = false;
      notify({ kind: 'protectedData', available });
    });
    expect(screen.queryByTestId(body)).toBeNull();
    await act(async () => {
      available = true;
      notify({ kind: 'protectedData', available });
    });
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(lookup.mock.calls.length).toBeGreaterThan(initial);
    // Active can drop while a still-current holder is parked behind a nested route.
    await view.rerender(dashboard(false));
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await view.rerender(dashboard(true));
    expect(await screen.findByTestId(body)).toBeVisible();

    await act(async () => {
      owns = false;
      for (const change of ownerChanges) change();
    });
    expect(screen.queryByTestId(body)).toBeNull();
  } finally {
    await view.unmount();
    app.restore();
    clock.mockRestore();
    AppState.currentState = originalPhase;
    fixture.close();
  }
});
