import { localConversationMemoryIdPrefix } from '@orot/storage';
import { readProtectedOrdinaryCatalog } from '../catalog';
import { stampRecentVisitRows, visibleVisitVersion } from '../recentVisitStamp';
import {
  recentConversationTapRevision,
  stampRecentConversationRows,
} from '../recentConversationTapRevision';
import { recentSummaryStamp } from '../catalogRowOwner';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import {
  collectAllRecentCatalogPages,
  openCanonicalRecentCatalogFixture,
  settleAllRecentCatalogIndexes,
} from '../testSupport/recentRecordsIndexedFixture';

test('indexed recent catalog matches stock ordering, paging, time zones, damaged exclusions, tap stamps, and same-commit removals', async () => {
  const { database, repo, close } = await openCanonicalRecentCatalogFixture();
  try {
    const tieUtc = '2026-11-22T10:00:00.000Z';
    const tieSeoul = '2026-11-22T19:00:00.000+09:00';
    const tieLegacy = '2026-11-22T10:00:00.000';
    const earlierNy = '2026-11-22T04:59:59.000-05:00';

    await database.transaction(async tx => {
      await tx.execute(
        "INSERT INTO conversation_artifact_sessions (id, generation, hidden, version) VALUES ('s1', 0, 0, 1)",
      );
      await tx.execute(
        "INSERT INTO conversation_artifact_sessions (id, generation, hidden, version) VALUES ('s-hidden', 0, 1, 1)",
      );
      const summaryBody = (
        id: string,
        createdAt: string,
        presentation?: 'symptom_summary',
      ) =>
        JSON.stringify({
          id,
          createdAt,
          providerId: 'fixture',
          modelId: 'fixture',
          sources: [],
          analysis: {
            ...(presentation ? { presentation } : {}),
            hypotheses: [],
          },
        });
      const insertSummary = (id: string, createdAt: string, body: string) =>
        tx.execute(
          'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
          [id, createdAt, 'fixture', body],
        );
      await insertSummary(
        'sum-health',
        tieUtc,
        summaryBody('sum-health', tieUtc, 'symptom_summary'),
      );
      await insertSummary(
        'sum-poss',
        tieSeoul,
        summaryBody('sum-poss', tieSeoul),
      );
      await insertSummary('sum-damaged', tieUtc, '{not-json');
      await insertSummary(
        'sum-quarantined',
        tieUtc,
        summaryBody('sum-quarantined', tieUtc),
      );
      await tx.execute(
        "INSERT INTO summary_period_policy (summary_id, status) VALUES ('sum-quarantined', 'quarantined')",
      );

      await tx.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          'conv-poss',
          's1',
          tieLegacy,
          JSON.stringify({
            id: 'conv-poss',
            sessionId: 's1',
            status: 'complete',
            entryIntent: 'possibilities',
            answer: 'Plain answer',
            createdAt: tieLegacy,
          }),
        ],
      );
      const patternQuestion = 'Synthetic pattern question';
      await tx.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          'conv-pat',
          's1',
          earlierNy,
          JSON.stringify({
            id: 'conv-pat',
            sessionId: 's1',
            status: 'complete',
            question: patternQuestion,
            answer: 'Synthetic pattern answer',
            createdAt: earlierNy,
            healthPattern: savedHealthPattern,
          }),
        ],
      );
      await tx.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('conv-pat', 's1', 1, ?, ?, 'completed')",
        [patternQuestion, earlierNy],
      );
      await tx.execute(
        "INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES ('conv-pat', 's1', 'conv-pat')",
      );
      await tx.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          'conv-hidden',
          's-hidden',
          tieUtc,
          JSON.stringify({
            id: 'conv-hidden',
            sessionId: 's-hidden',
            status: 'complete',
            entryIntent: 'possibilities',
            createdAt: tieUtc,
          }),
        ],
      );

      await tx.execute(
        'INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
        [
          'vq-1',
          tieSeoul,
          tieSeoul,
          tieSeoul,
          JSON.stringify({ id: 'vq-1', appointmentId: 'appt-1' }),
        ],
      );
      await tx.execute(
        'INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
        [
          'vq-2',
          earlierNy,
          earlierNy,
          earlierNy,
          JSON.stringify({ id: 'vq-2', appointmentId: 'appt-2' }),
        ],
      );
      await tx.execute(
        "INSERT INTO visit_period_policy (question_id, revision, status) VALUES ('vq-2', 'r1', 'quarantined')",
      );
      await tx.execute(
        "INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json) VALUES ('vq-bad', ?, ?, ?, '{}')",
        [tieUtc, tieUtc, tieUtc],
      );

      const activeNote = `${localConversationMemoryIdPrefix}active`;
      const oldNote = `${localConversationMemoryIdPrefix}old`;
      await tx.execute(
        "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, '{}')",
        [oldNote, earlierNy, earlierNy],
      );
      await tx.execute(
        "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, supersedes_id, payload_json) VALUES (?, 'note', 0, ?, ?, ?, '{}')",
        [activeNote, tieUtc, tieUtc, oldNote],
      );
    });

    await settleAllRecentCatalogIndexes(database);

    const indexed = await collectAllRecentCatalogPages(database, true, 3);
    const stock = await collectAllRecentCatalogPages(database, false, 3);
    expect(indexed).toEqual(stock);
    expect(indexed.map(row => row.key)).toEqual(
      expect.arrayContaining([
        'summary:sum-health',
        'summary:sum-poss',
        // An unverified period stops new use, not display.
        'summary:sum-quarantined',
        'conversation:conv-poss',
        'conversation:conv-pat',
        'visit:appt-1',
        `memory:${localConversationMemoryIdPrefix}active`,
      ]),
    );
    expect(indexed.map(row => row.key)).not.toEqual(
      expect.arrayContaining([
        'summary:sum-damaged',
        'conversation:conv-hidden',
        'visit:appt-2',
        `memory:${localConversationMemoryIdPrefix}old`,
      ]),
    );

    await database.transaction(async tx => {
      const rows = await readProtectedOrdinaryCatalog(
        tx,
        undefined,
        undefined,
        20,
      );
      await stampRecentVisitRows(tx, rows);
      await stampRecentConversationRows(tx, rows, () => true);
      expect(
        visibleVisitVersion(rows.find(row => row.key === 'visit:appt-1')!),
      ).toBeDefined();
      expect(
        recentSummaryStamp(rows.find(row => row.key === 'summary:sum-health')!),
      ).toBeDefined();
      expect(
        recentConversationTapRevision(
          rows.find(row => row.key === 'conversation:conv-poss')!,
        ),
      ).toBeDefined();
    });

    // Same-commit deletion and full data clear never return via fill. A result
    // whose period can no longer be verified stays listed.
    await database.transaction(async tx => {
      await tx.execute(
        "INSERT INTO conversation_deleted_artifacts (id) VALUES ('conv-poss')",
      );
      await tx.execute(
        "INSERT INTO summary_period_policy (summary_id, status) VALUES ('sum-poss', 'quarantined')",
      );
      const insideCommit = await readProtectedOrdinaryCatalog(tx, undefined);
      expect(insideCommit.map(row => row.key)).not.toContain(
        'conversation:conv-poss',
      );
      expect(insideCommit.map(row => row.key)).toContain('summary:sum-poss');
    });
    await settleAllRecentCatalogIndexes(database);
    const afterCommit = await collectAllRecentCatalogPages(database, true, 10);
    expect(afterCommit.map(row => row.key)).not.toContain(
      'conversation:conv-poss',
    );
    expect(afterCommit.map(row => row.key)).toContain('summary:sum-poss');

    await repo.deleteAllLocalData();
    await database.execute('DELETE FROM manual_history_entries');
    await settleAllRecentCatalogIndexes(database);
    expect(await collectAllRecentCatalogPages(database, true, 10)).toEqual([]);
  } finally {
    close();
  }
});
