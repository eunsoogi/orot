// At a Glance never shows a saved Health Record Summary's look-up period:
// not as text, not as an accessibility element, and not as an empty line in
// its place. The same saved run is checked on the live widget, on a re-read
// after the widget remounts, and on the startup (splash) preview. Its source
// date and body date stay visible, and the saved look-up range itself is
// unchanged. Deterministic synthetic model responses; synthetic data only.
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';
import { AppState, NativeModules } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository } from '@orot/storage';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { overviewHealthSummaryDocumentFixture } from './overviewHealthSummaryDocumentFixture';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from './StartupOverviewReportViews';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  installProtection,
  now,
  openFixture,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}
function Preview() {
  return useStartupOverviewReportViews().summary ?? null;
}

// A body date inside the saved section text; it must stay visible.
const FINDING =
  '2026-10-02 종합건강검진 결과 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
// The saved source label carries the record's own date; it must stay visible.
const SOURCE_DATE = '검사일 2026-10-02';
const CARD = 'health-summary-card';
const CHIP = 'overview-artifact-health-summary-section-0-citation-0';

/** Every text and accessibility label rendered inside one subtree. */
function readable(root: TestInstance): string[] {
  const out: string[] = [];
  const visit = (node: TestInstance | string) => {
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    const label = node.props.accessibilityLabel;
    if (typeof label === 'string') out.push(label);
    node.children.forEach(visit);
  };
  visit(root);
  return out;
}

/** Host text rows inside the card that render nothing: a line left blank
 * where a removed row used to be. Decorative fixed-size views (icon slots,
 * dividers) are not rows and are not counted. */
function emptyTextRows(root: TestInstance): TestInstance[] {
  return root.queryAll(
    node =>
      node.type === 'Text' && readable(node).every(text => text.trim() === ''),
  );
}

/** The look-up period is absent as text, accessibility element, and gap,
 * while the record and body dates that are not the period remain. */
function expectNoLookUpPeriod() {
  const card = screen.getByTestId(CARD);
  expect(screen.queryByTestId('health-summary-period')).toBeNull();
  const texts = readable(card).join('\n');
  for (const piece of [
    window.fromInclusive,
    window.toExclusive,
    ' 이상 · ',
    ' 미만 (',
  ])
    expect(texts).not.toContain(piece);
  expect(screen.queryByLabelText(/이상 · .* 미만/)).toBeNull();
  expect(emptyTextRows(card)).toEqual([]);
  // The first rendered line is the saved section, not a period or a blank.
  const firstText = card.queryAll(
    node => node.type === 'Text' && readable(node).join('').trim() !== '',
  )[0];
  expect(readable(firstText!).join('')).not.toMatch(/이상|미만/);
  expect(card).toHaveTextContent(FINDING, { exact: false });
  expect(screen.getByTestId(CHIP)).toHaveTextContent(SOURCE_DATE, {
    exact: false,
  });
}

test.each(['live widget', 're-read', 'startup preview'] as const)(
  'At a Glance omits the summary look-up period on the %s',
  async path => {
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const native = NativeModules.ConversationExecutionModule;
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: async () => true,
    };
    const scene = installOverviewNativeSceneFixture();
    installProtection(true);
    const f = await overviewHealthSummaryDocumentFixture({
      query: '콜레스테롤',
      finding: FINDING,
      documentsOnly: true,
      data: database => ({
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        rag: passThroughRag,
      }),
    });
    const { database, storage } = await openFixture(f);
    const store = createConversationSessions(
      f.services.conversationSessionOptions!(),
    );
    const controller = new AbortController();
    const model = { providerId: apple.provider.id, modelId: apple.modelId };
    const owner = (
      <Summary
        active
        store={store}
        services={f.services}
        openStorage={f.openStorage}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />
    );
    try {
      jest.mocked(getGenericPassword).mockResolvedValue({
        service: 'com.orot.mobile.provider-selection.v1',
        username: 'provider-selection',
        password: JSON.stringify(model),
        storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
      });
      await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => true,
      );
      await saveSyntheticDocument(
        f.database,
        syntheticCheckupDocument(),
        '2026-10-02T00:00:00+00:00',
      );
      await store.synchronizeModel();

      // Live: the widget's own request creates and shows the saved summary.
      // Every path starts from this one saved run.
      const live = await render(owner);
      await fireEvent.press(
        screen.getByTestId('overview-artifact-health-summary-create'),
      );
      expect(await screen.findByTestId(CARD)).toBeVisible();
      if (path === 'live widget') expectNoLookUpPeriod();
      await live.unmount();

      if (path === 're-read') {
        // A remounted widget reads the same saved run back.
        const reread = await render(owner);
        expect(await screen.findByTestId(CARD)).toBeVisible();
        expectNoLookUpPeriod();
        await reread.unmount();
      }
      if (path !== 'startup preview') return;

      // Startup preview: the splash read of the same saved run.
      await storage.continuousSession(
        model,
        'startup',
        new Date(now).toISOString(),
        controller.signal,
      );
      await ensureConversationArtifactSchema(database);
      const reports = await readStartupOverviewReports({
        database,
        isCurrentDatabase: candidate => candidate === database,
        signal: controller.signal,
        selected: new Set(['summary']),
      });
      expect(reports.summary.status).toBe('ready');
      // Only the display changed: the saved look-up range is still the
      // generation input it was saved with.
      expect(
        reports.summary.status === 'ready' &&
          reports.summary.result.reference.window,
      ).toEqual(window);
      const preview = await render(
        <StartupOverviewReportInputs.Provider
          value={{ state: 'checked', reports }}
        >
          <Preview />
        </StartupOverviewReportInputs.Provider>,
      );
      expectNoLookUpPeriod();
      await preview.unmount();
      // Display makes no extra model call.
      expect(f.synthesize).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
      store.dispose();
      scene.restore();
      NativeModules.ConversationExecutionModule = native;
      app.restore();
      AppState.currentState = originalPhase;
      f.close();
    }
  },
);
