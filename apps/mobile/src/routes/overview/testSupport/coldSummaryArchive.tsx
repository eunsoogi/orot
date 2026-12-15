import { expectSummarySelections } from './expectSummarySelections';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import {
  consent,
  localData,
} from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  join,
  mkdtempSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { Mounted, setup } from './summaryRecovery';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import {
  createOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
} from '../overviewHealthSummaryRead';
import { fingerprint } from '../../../aiFeatures/integration/evidenceUtils';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { SqlDatabase } from '@orot/storage';

const current = () => true;
// Simulate an earlier app stopping after the standalone commit, before any turn.
export async function appendUnlinked(db: SqlDatabase, summaryId: string) {
  const storage = createSymptomSummaryStorage(db);
  const source = await storage.read(summaryId);
  if (!source) throw Error('Missing seed');
  const createdAt = new Date(Date.parse(source.createdAt) + 1000).toISOString();
  const id = createdAt + '-orphan';
  await storage.append({ ...source, id, createdAt });
  return id;
}
export async function seed() {
  const file = join(
    mkdtempSync(join(tmpdir(), 'recovery-3630-')),
    'legacy.sqlite',
  );
  const { f, props, store, append } = await setup(file);
  const view = await render(<Mounted {...props} />);
  try {
    for (let i = 0; i < 2; i++) {
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '분석하기' })).toBeEnabled(),
      );
      await fireEvent.press(screen.getByRole('button', { name: '분석하기' }));
      await screen.findByTestId('health-summary-card');
    }
    const lease = store.savedReportLease(store.getSnapshot().activeId)!;
    const turns = (
      await f.database.execute(
        'SELECT id,created_at FROM conversation_artifacts ORDER BY created_at DESC',
      )
    ).rows;
    const id = String(turns[0]!.id);
    const summary = append.mock.calls[1]![0];
    const [row] = await f.artifactStorage.readSessionPresentationMany(
      lease.id,
      lease.version,
      [id],
    );
    if (row?.status !== 'complete' || !row.healthSummary)
      throw Error('No original');
    expect(
      row.healthSummary.archivedSectionCitations?.flat().length,
    ).toBeGreaterThan(0);
    return {
      file,
      lease,
      id,
      createdAt: String(turns[0]!.created_at),
      summaryId: summary.id,
      revision: fingerprint(await f.storage.read(summary.id)),
      body: row.healthSummary,
      neighbor: await originals(f.database, id),
    };
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
}
export async function originals(db: SqlDatabase, id: string) {
  return (
    await db.execute(
      'SELECT id,result_json FROM symptom_summary_runs UNION ALL SELECT id,result_json FROM conversation_artifacts UNION ALL SELECT request_id,message_id FROM conversation_completions WHERE request_id<>? ORDER BY 1',
      [id],
    )
  ).rows;
}
type Seed = Awaited<ReturnType<typeof seed>>;
export async function reopen(
  s: Seed,
  check: (
    db: SqlDatabase,
    read: () => ReturnType<typeof readOverviewHealthSummary>,
    store: ReturnType<typeof createConversationSessions>,
  ) => Promise<void>,
  hidden = false,
) {
  const fresh = openSqliteTestDatabase(s.file);
  const db = guardedNativeDatabase(fresh.database);
  const storage = createConversationArtifactStorage(db);
  const services = createAiFeatureServices(consent, {
    loadLocalData: async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    }),
  });
  const store = createConversationSessions(
    services.conversationSessionOptions!(),
  );
  try {
    const admission = store.attachExisting(
      s.lease.id,
      s.lease.version,
      s.createdAt,
    );
    if (hidden) {
      await expect(admission).rejects.toThrow('Conversation is unavailable.');
      expect(await link(db, s.id)).toHaveLength(0);
      return;
    }
    await admission;
    const lease = store.savedReportLease(store.getSnapshot().activeId)!;
    expect(lease).toMatchObject(s.lease);
    const read = () =>
      readOverviewHealthSummary(
        async () => createOverviewHealthSummaryStorage(db, storage, current),
        lease,
        undefined,
        current,
      );
    await check(db, read, store);
  } finally {
    store.dispose();
    fresh.close();
  }
}
export const link = async (db: SqlDatabase, id: string) =>
  (
    await db.execute(
      'SELECT message_id FROM conversation_completions WHERE request_id=?',
      [id],
    )
  ).rows;
export async function expectRecovered(s: Seed) {
  await reopen(s, async (db, read) => {
    const value = await read();
    expect(value).toMatchObject({
      status: 'saved',
      target: {
        turnId: s.id,
        summary: { id: s.summaryId, revision: s.revision },
      },
      result: s.body,
    });
    expect(await link(db, s.id)).toEqual([{ message_id: s.id }]);
    expect(await originals(db, s.id)).toEqual(s.neighbor);
    await expectSummarySelections(
      db,
      s.summaryId,
      s.body.analysis.hypotheses[0]!.summary,
      2,
    );
  });
}
