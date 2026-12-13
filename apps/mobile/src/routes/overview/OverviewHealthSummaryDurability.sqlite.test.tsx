import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { reopenCertifiedRecentSummary } from '../../generatedReports/recentSummaryTap';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { subscribeRecentMaterialChanges } from '../../storage/agentMemoryVisibilityEvents';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import {
  createOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
} from './overviewHealthSummaryRead';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { installProtection } from './testSupport/overviewPossibilityFixture';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../encounterReview/localEncounterProtection');
registerOverviewNativeSceneFixture();

test('one generated original survives tab and app return and reopens from Overview, Recent and the report catalog', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  installProtection(true);
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
  const folder = mkdtempSync(join(tmpdir(), 'summary-reopen-'));
  const file = join(folder, 'synthetic.sqlite');
  const f = await overviewHealthSummaryFixture(file, 0, openSqliteTestDatabase);
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const publish = jest.fn();
  const stop = subscribeRecentMaterialChanges(publish);
  const openStorage = async () =>
    createOverviewHealthSummaryStorage(
      f.database,
      f.artifactStorage,
      db => db === f.database,
    );
  function Card({ active }: { active: boolean }) {
    return (
      useOverviewHealthSummaryArtifact({
        active,
        store,
        services: f.services,
        openStorage,
        onOpenSource: jest.fn(),
        onLinkError: jest.fn(),
      }) ?? null
    );
  }
  let close = f.close;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await store.synchronizeModel();
    view = await render(<Card active />);
    const create = 'overview-artifact-health-summary-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    const text = f.saved.analysis.hypotheses[0]!.summary;
    expect(await screen.findByText(text)).toBeVisible();
    const current = () => true;
    const lease = store.savedReportLease(store.getSnapshot().activeId)!;
    const live = await readOverviewHealthSummary(
      openStorage,
      lease,
      undefined,
      () => true,
    );
    if (live?.status !== 'saved' || !live.target.summary)
      throw Error('Missing live Summary');
    const { id, revision } = live.target.summary;
    const candidate = {
      id: live.target.turnId,
      reference: live.result.reference,
    };
    // Neither a missing live turn nor a revision mismatch authorizes another body.
    await expect(
      readOverviewHealthSummary(
        openStorage,
        lease,
        { ...candidate, revision: 'old' },
        current,
      ),
    ).rejects.toMatchObject({ messageKey: 'overview.widget.summary.stale' });
    await expect(
      readOverviewHealthSummary(
        async () => ({
          ...(await openStorage()),
          newestSummary: async () => null,
        }),
        lease,
        candidate,
        current,
      ),
    ).rejects.toMatchObject({ messageKey: 'overview.widget.summary.missing' });
    await expect(
      readOverviewHealthSummary(openStorage, lease, candidate, () => false),
    ).resolves.toBeUndefined();
    const saved = await f.storage.read(id);
    expect(fingerprint(saved)).toBe(revision);
    await f.storage.append(saved!);
    expect(publish).toHaveBeenCalledTimes(1);
    await view.rerender(<Card active={false} />);
    await act(async () => app.move('background'));
    await act(async () => app.move('active'));
    await view.rerender(<Card active />);
    expect(await screen.findByText(text)).toBeVisible();
    await view.unmount();
    view = undefined;
    store.dispose();
    f.close();
    const fresh = openSqliteTestDatabase(file);
    close = fresh.close;
    const db = guardedNativeDatabase(fresh.database);
    const reopened = await readOverviewHealthSummary(
      async () =>
        createOverviewHealthSummaryStorage(
          db,
          createConversationArtifactStorage(db),
          current,
        ),
      lease,
      undefined,
      current,
    );
    expect(reopened).toMatchObject({ status: 'saved', target: live.target });
    expect(fingerprint(await createSymptomSummaryStorage(db).read(id))).toBe(
      revision,
    );
    const signal = new AbortController().signal;
    let page = await readProtectedRecentMaterialPage(
      { database: db, isCurrent: current },
      undefined,
      { signal, isCurrent: current },
    );
    while (page.kind === 'pending') page = await page.advance();
    expect(page.rows.map(row => row.id)).toEqual([id]);
    const recent = await reopenCertifiedRecentSummary(page.rows[0]!, current);
    if (recent?.origin !== 'summary') throw Error('Missing recent selection');
    const reader = createGeneratedReportReader(db, undefined, current);
    const rows = await reader.list();
    expect(rows.map(row => row.key)).toEqual([recent.key]);
    for (const row of [recent, rows[0]!]) {
      const detail = await reader.read(row, signal);
      expect(detail?.analysis?.savedSummary).toMatchObject({
        status: 'saved',
        id,
      });
      expect(detail?.paragraphs).toContain(text);
    }
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    if (view) {
      await view.unmount();
      store.dispose();
    }
    close();
    app.restore();
    AppState.currentState = phase;
    rmSync(folder, { recursive: true, force: true });
  }
});
