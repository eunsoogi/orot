import { captureCatalogDeletionFixture } from '../testSupport/captureCatalogDeletionFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { prepareOtherCatalogRemoval } from '../otherCatalogExclusions';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { createGeneratedReportReader } from '../readers';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

jest.mock('../../ragConversation/conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').conversationExecutionNativeMock(),
);

test('the generated list confirms and deletes the exact persistent item for every kind', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-materials-reopen-'));
  const path = join(directory, 'records.sqlite');
  const f = await setup(path);
  const database = guardedNativeDatabase(f.db);
  const receipts = captureCatalogDeletionFixture();
  const originalState = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    end: () => {},
    isActive: async () => false,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const time = '2035-01-01T00:00:00Z';
  let unmount: (() => Promise<void>) | undefined;
  try {
    await f.save('pattern', {
      healthPattern: savedHealthPattern,
      sources: [f.personal],
      citations: [f.personal.reference],
    });
    await f.save('conversation-answer', { entryIntent: 'possibilities' });
    await createSymptomSummaryStorage(f.db).prepareRetentionGuards();
    for (const [id, presentation] of [
      ['standalone-possibility', undefined],
      ['health-summary', 'symptom_summary'],
      ['daily-report', undefined],
    ] as const) {
      await f.db.execute('INSERT INTO symptom_summary_runs VALUES (?,?,?,?)', [
        id,
        time,
        'synthetic',
        JSON.stringify({
          id,
          analysis: { hypotheses: [], ...(presentation && { presentation }) },
          sources: [],
          providerId: 'local',
          modelId: 'synthetic',
        }),
      ]);
      await f.db.execute(
        'INSERT INTO summary_period_policy (summary_id, status) VALUES (?, ?)',
        [id, 'current'],
      );
    }
    await f.db.execute(
      'INSERT INTO daily_report_revisions (identity_key, revision, run_id) VALUES (?,?,?)',
      ['synthetic-day', 1, 'daily-report'],
    );
    for (const [id, appointmentId] of [
      ['question-1', 'visit'],
      ['question-2', 'visit'],
      ['question-kept', 'another-visit'],
    ]) {
      await f.db.execute(
        'INSERT INTO visit_questions (id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
        [id, time, time, time, JSON.stringify({ appointmentId })],
      );
    }

    const reader = createGeneratedReportReader(
      database,
      undefined,
      db => db === database,
    );
    const ui = await render(
      <GeneratedReportBrowser
        destination
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        open={async () => reader}
      />,
    );
    unmount = ui.unmount;
    for (const key of [
      'summary:health-summary',
      'summary:daily-report',
      'visit:visit',
      'summary:standalone-possibility',
      'conversation:conversation-answer',
      'conversation:pattern',
    ]) {
      const swipe = await ui.findByTestId(`generated-report-swipe-${key}`);
      const saved = await listGeneratedReports(f.db);
      expect(saved.find(row => row.key === key)?.unavailable).toBe(false);
      const alerts = alert.mock.calls.length;
      await fireEvent(swipe, 'materialSwipeReveal', {
        nativeEvent: { revealed: true },
      });
      expect(alert).toHaveBeenCalledTimes(alerts);
      await fireEvent(swipe, 'materialSwipeAction', {
        nativeEvent: { index: 0, actionID: `generated-report-remove-${key}` },
      });
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(alerts + 1));
      expect((await listGeneratedReports(f.db)).map(row => row.key)).toContain(
        key,
      );
      const confirm = alert.mock.calls
        .at(-1)?.[2]
        ?.find(button => button.style === 'destructive');
      await act(async () => {
        confirm?.onPress?.();
      });
      await waitFor(() =>
        expect(ui.queryByTestId(`generated-report-${key}`)).toBeNull(),
      );
      expect(
        (await listGeneratedReports(f.db)).map(row => row.key),
      ).not.toContain(key);
      receipts.expectCatalog(database, key);
    }
    expect((await listGeneratedReports(f.db)).map(row => row.key)).toEqual([
      'visit:another-visit',
    ]);
    expect((await listRecentMaterial(f.db)).map(row => row.key)).toEqual([
      'visit:another-visit',
    ]);
    expect(
      (await f.db.execute('SELECT id FROM symptom_summary_runs')).rows,
    ).toEqual([]);
    expect((await f.db.execute('SELECT id FROM visit_questions')).rows).toEqual(
      [{ id: 'question-kept' }],
    );
    expect(
      (await f.db.execute('SELECT id FROM conversation_artifacts')).rows,
    ).toEqual([]);
  } finally {
    await unmount?.();
    receipts.stop();
    alert.mockRestore();
    AppState.currentState = originalState;
    f.close();
    try {
      const reopened = openSqliteTestDatabase(path);
      try {
        expect(
          (await listGeneratedReports(reopened.database)).map(row => row.key),
        ).toEqual(['visit:another-visit']);
        expect(
          (await listRecentMaterial(reopened.database)).map(row => row.key),
        ).toEqual(['visit:another-visit']);
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  }
});

test('same-timestamp visit revisions and retired access invalidate a prepared removal', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-material-catalog-'));
  const path = join(directory, 'records.sqlite');
  const f = await setup(path);
  try {
    const time = '2035-01-01T00:00:00Z';
    for (const [id, endpoint] of [
      ['a1', 'a'],
      ['a2', 'a'],
      ['b1', 'b'],
    ]) {
      await f.db.execute(
        'INSERT INTO visit_questions (id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
        [id, time, time, time, JSON.stringify({ appointmentId: endpoint })],
      );
    }
    const row = (await listGeneratedReports(f.db, undefined, true)).find(
      item => item.key === 'visit:a',
    );
    if (!row) throw new Error('Missing synthetic appointment group');
    let allowed = true;
    const authority = {
      current: () => allowed,
      confirmProtected: async () => allowed,
    };
    const stale = await prepareOtherCatalogRemoval(f.db, row, authority);
    expect(stale).toBeDefined();
    // An authored edit can keep the maximally visible timestamp and member identities.
    await f.db.execute(
      "UPDATE visit_questions SET payload_json=json_set(payload_json,'$.answer','synthetic') WHERE id='a2'",
    );
    expect(await stale?.()).toBe(false);
    const edited = (await listGeneratedReports(f.db, undefined, true)).find(
      item => item.key === 'visit:a',
    );
    if (!edited) throw new Error('Missing revised synthetic appointment group');
    expect(edited.createdAt).toEqual(row.createdAt);
    expect(edited.removalVersion).not.toEqual(row.removalVersion);
    expect(
      await prepareOtherCatalogRemoval(f.db, row, authority),
    ).toBeUndefined();
    const retired = await prepareOtherCatalogRemoval(f.db, edited, authority);
    expect(retired).toBeDefined();
    allowed = false;
    expect(await retired?.()).toBe(false);
    allowed = true;
    expect(await retired?.()).toBe(false);
    const confirmed = await prepareOtherCatalogRemoval(f.db, edited, authority);
    expect(await confirmed?.()).toBe(true);
    expect(await confirmed?.()).toBe(false);
  } finally {
    f.close();
    try {
      const reopened = openSqliteTestDatabase(path);
      try {
        expect(
          (await listGeneratedReports(reopened.database)).map(row => row.key),
        ).toEqual(['visit:b']);
        expect(
          (
            await reopened.database.execute(
              'SELECT id FROM visit_questions ORDER BY id',
            )
          ).rows,
        ).toEqual([{ id: 'b1' }]);
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  }
});
