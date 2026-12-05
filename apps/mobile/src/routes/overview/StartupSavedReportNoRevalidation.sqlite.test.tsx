import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { now } from './testSupport/overviewPossibilityFixture';
import { act, render, screen } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import * as artifactFreshness from '../../storage/conversationArtifactFreshness';
import * as evidenceFreshness from '../../storage/retainedEvidenceFreshness';
import * as periods from '../../storage/symptomSummaryPeriods';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

// Synthetic heart-rate volume inside the cited period.
const periodObservations = 400;

// Installed for the whole file: listeners added under it must keep a
// subscription to remove when later tests unmount.
let app: ReturnType<typeof captureOverviewAppState>;
beforeAll(() => {
  app = captureOverviewAppState();
});
afterAll(() => app.restore());

/** Every content, evidence and aggregate check the save path runs. */
function spyValidation() {
  const spies = [
    jest.spyOn(artifactFreshness, 'assertConversationArtifactCurrent'),
    jest.spyOn(evidenceFreshness, 'assertRetainedEvidenceCurrent'),
    jest.spyOn(periods, 'assertSummaryPeriodCurrent'),
  ];
  return {
    reset: () => spies.forEach(spy => spy.mockClear()),
    calls: () => spies.map(spy => spy.mock.calls.length),
    restore: () => spies.forEach(spy => spy.mockRestore()),
  };
}

async function withScene(work: () => Promise<void>) {
  const appState = AppState.currentState;
  const native = NativeModules.ConversationExecutionModule;
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  };
  const scene = installOverviewNativeSceneFixture();
  try {
    await work();
  } finally {
    AppState.currentState = appState;
    scene.restore();
    NativeModules.ConversationExecutionModule = native;
  }
}

/** A saved report was validated when it was saved. Showing it again — the
 * cold first display, a reopen, the live widget, an app return and the
 * report detail — reads the committed row and runs none of those checks. */
test('saved Possibility display, reopen, app return and detail run no validation', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'possibility',
      controller.signal,
      undefined,
      { periodObservations },
    );
    const validation = spyValidation();
    const store = seeded.newStore();
    try {
      validation.reset();
      // Cold first display, then a reopen of the same preview.
      for (let open = 0; open < 2; open++) {
        const preview = await mountStartupPreview(seeded.database);
        try {
          expect(screen.getByText(answer.observations)).toBeVisible();
        } finally {
          await preview.unmount();
        }
      }
      expect(validation.calls()).toEqual([0, 0, 0]);

      // The live widget, through a background and foreground return.
      await store.attachExisting('selected', 0, now);
      const view = await render(
        <seeded.Screen store={store} send={jest.fn()} />,
      );
      try {
        expect(await screen.findByText(answer.observations)).toBeVisible();
        await act(async () => app.move('background'));
        await act(async () => app.move('active'));
        expect(screen.getByText(answer.observations)).toBeVisible();
      } finally {
        await view.unmount();
      }
      expect(validation.calls()).toEqual([0, 0, 0]);

      // The saved report detail.
      const row = (
        await seeded.database.execute(
          'SELECT a.id, a.created_at, s.version FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id = a.session_id WHERE a.session_id = ?',
          ['selected'],
        )
      ).rows[0] as { id: string; created_at: string; version: number };
      const detail = await seeded.storage.readSavedPossibilityDetail({
        artifactId: row.id,
        createdAt: row.created_at,
        lease: { id: 'selected', version: row.version },
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(detail?.savedArtifact?.id).toBe(row.id);
      expect(validation.calls()).toEqual([0, 0, 0]);
    } finally {
      store.dispose();
      AppState.currentState = 'active';
      validation.restore();
      controller.abort();
      seeded.close();
    }
  }));

test('saved Health Record Summary display and reopen run no validation', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'summary',
      controller.signal,
      undefined,
      { periodObservations },
    );
    const validation = spyValidation();
    try {
      validation.reset();
      for (let open = 0; open < 2; open++) {
        const preview = await mountStartupPreview(seeded.database);
        try {
          expect(screen.getByTestId('health-summary-card')).toBeVisible();
        } finally {
          await preview.unmount();
        }
      }
      expect(validation.calls()).toEqual([0, 0, 0]);
    } finally {
      validation.restore();
      controller.abort();
      seeded.close();
    }
  }));

/** The save path still validates: a strict read of the same report (what
 * tools, bookmarks and new answers reuse) checks the evidence again. */
test('a strict read of the saved Possibility still validates', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'possibility',
      controller.signal,
    );
    const validation = spyValidation();
    try {
      const row = (
        await seeded.database.execute(
          'SELECT a.id, a.created_at, s.version FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id = a.session_id WHERE a.session_id = ?',
          ['selected'],
        )
      ).rows[0] as { id: string; created_at: string; version: number };
      validation.reset();
      expect(
        await seeded.storage.readPossibilityOriginal({
          artifactId: row.id,
          createdAt: row.created_at,
          lease: { id: 'selected', version: row.version },
          current: () => true,
          confirmProtected: async () => true,
        }),
      ).not.toBeNull();
      expect(validation.calls()[0]).toBeGreaterThan(0);
    } finally {
      validation.restore();
      controller.abort();
      seeded.close();
    }
  }));
