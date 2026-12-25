import { installProviderDiagnosticsBridge } from '../../../test-support/providerDiagnosticsBridge';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import * as lineageIndex from '../conversationToolLineage';

const { hrtime } = require('node:process') as {
  hrtime: { bigint: () => bigint };
};

// Synthetic full terminal-event writes must retain every dependency with constant SQL call count.
// Timing is diagnostic only; assertions do not depend on host speed.
test('profiles terminal tool writes with all retained record dependencies', async () => {
  for (const count of [1000, 4000]) {
    const { database, close } = openSqliteTestDatabase(':memory:');

    let acquiredAt = 0n;
    let acquiredMs = 0;
    const report = jest.fn(
      (_feature: string, stage: string, outcome: string) => {
        if (stage === 'tool_event_write_body' && outcome === 'started')
          acquiredAt = hrtime.bigint();
        if (stage === 'tool_event_write_settlement' && outcome === 'completed')
          acquiredMs = Number(hrtime.bigint() - acquiredAt) / 1e6;
      },
    );
    const restoreDiagnostics = installProviderDiagnosticsBridge(report);
    const prepare = lineageIndex.prepareToolLineageIndex;
    const preparation = jest.spyOn(lineageIndex, 'prepareToolLineageIndex');
    try {
      await prepareBorrowedDatabase(database);
      const records: {
        kind: 'health_observation';
        id: string;
        revision: string;
      }[] = [];
      await database.transaction(async tx => {
        for (let i = 0; i < count; i++) {
          const record = healthObservation(
            `sample-${i}`,
            'heart_rate',
            '2026-10-01T00:00:00Z',
          );
          records.push({
            kind: 'health_observation',
            id: record.id,
            revision: fingerprint(record),
          });
          await tx.execute(
            'INSERT INTO health_observations(id,effective_at,recorded_at,ingested_at,payload_json) VALUES(?,?,?,?,?)',
            [
              record.id,
              record.effectiveAt,
              record.recordedAt!,
              record.ingestedAt,
              JSON.stringify(record),
            ],
          );
        }
      });
      let active = false;
      let schemaCalls = 0;
      let activeTransactions = 0;
      const profile = new Map<
        string,
        { calls: number; rows: number; ms: number }
      >();
      const wrap = (tx: SqlExecutor): SqlExecutor => ({
        execute: async (query, parameters) => {
          const started = performance.now();
          const result = await tx.execute(query, parameters);
          if (active) {
            if (/^(?:CREATE|ALTER|DROP)\b/i.test(query.trimStart()))
              schemaCalls++;
            // The record read also checks the deletion marks.
            const key = query.includes('AS source_json')
              ? 'record-read'
              : query.includes('source_deletion_tombstones')
                ? 'deletion-fence'
                : query.includes('sqlite_master')
                  ? 'quarantine-table-check'
                  : query.includes('SELECT id FROM legacy_symptom_deleted')
                    ? 'quarantine-all-ids'
                    : query.includes('transcript_artifact_staleness')
                      ? 'stale-check'
                      : query.includes(
                            'INSERT OR IGNORE INTO conversation_tool_dependencies',
                          )
                        ? 'dependency-index'
                        : 'other';
            const p = profile.get(key) ?? { calls: 0, rows: 0, ms: 0 };
            p.calls++;
            p.rows += result.rows.length;
            p.ms += performance.now() - started;
            profile.set(key, p);
          }
          return result;
        },
      });
      const observed: SqlDatabase = {
        execute: wrap(database).execute,
        transaction: operation => {
          if (active) activeTransactions++;
          return database.transaction(tx =>
            operation({ ...tx, execute: wrap(tx).execute }),
          );
        },
      };
      const storage = createConversationArtifactStorage(observed);
      await storage.createSession('session', await storage.currentGeneration());
      const event = {
        version: 1 as const,
        operationRunId: 'run',
        callId: 'call',
        toolName: 'local_search',
        order: 1,
        status: 'started' as const,
        inputSummary: { sourceKind: 'personal_record' as const },
        sources: [],
      };
      const identity = {
        sessionId: 'session',
        messageId: 'message',
        createdAt: '2026-11-06T00:00:00.000Z',
        sessionVersion: 0,
      };
      await storage.appendToolEvent({ ...identity, event });
      const reference = {
        sourceKind: 'personal_record' as const,
        sourceId: 'group',
        sourceRevision: '1',
        evidenceId: 'group-evidence',
        evidenceRevision: '1',
        effectiveTime: null,
        reviewState: 'unknown' as const,
        locator: null,
      };
      active = true;
      report.mockClear();
      preparation.mockImplementation((...args) => {
        expect(activeTransactions).toBe(0);
        expect(report.mock.calls).toContainEqual([
          'storage',
          'tool_event_write_decode',
          'started',
        ]);
        return prepare(...args);
      });
      const start = performance.now();
      await storage.appendToolEvent({
        ...identity,
        event: {
          ...event,
          status: 'completed',
          resultSummary: { referenceCount: 1 },
          sources: [reference],
        },
        dependencies: [{ reference, records }],
      });
      active = false;
      expect(
        report.mock.calls.filter(([, stage]) =>
          stage.startsWith('tool_event_write_'),
        ),
      ).toEqual([
        ['storage', 'tool_event_write_setup', 'started'],
        ['storage', 'tool_event_write_setup', 'completed'],
        ['storage', 'tool_event_write_decode', 'started'],
        ['storage', 'tool_event_write_decode', 'completed'],
        ['storage', 'tool_event_write_admission', 'started'],
        ['storage', 'tool_event_write_admission', 'completed'],
        ['storage', 'tool_event_write_body', 'started'],
        ['storage', 'tool_event_write_lineage_validation', 'started'],
        ['storage', 'tool_event_write_lineage_validation', 'completed'],
        ['storage', 'tool_event_write_body', 'completed'],
        ['storage', 'tool_event_write_settlement', 'started'],
        ['storage', 'tool_event_write_settlement', 'completed'],
      ]);
      console.info(
        'TERMINAL_WRITE_PROFILE',
        JSON.stringify({
          count,
          acquiredMs,
          totalMs: performance.now() - start,
          profile: Object.fromEntries(profile),
          schemaCalls,
        }),
      );
      expect(preparation).toHaveBeenCalledTimes(2);
      expect(profile.get('deletion-fence')?.calls).toBe(1);
      expect(profile.get('record-read')?.calls).toBe(1);
      expect(profile.get('dependency-index')?.calls).toBe(1);
      // The owning schema installs policy before the write; warm writes must not repeat DDL.
      expect(schemaCalls).toBe(0);
      // The owner fence and prior event share one read in the owning transaction.
      expect(activeTransactions).toBe(1);
      expect([...profile.values()].reduce((n, p) => n + p.calls, 0)).toBe(6);
      const indexed = await database.execute(
        'SELECT count(*) AS count FROM conversation_tool_dependencies',
      );
      expect(indexed.rows[0]?.count).toBe(count + 2);
    } finally {
      preparation.mockRestore();
      restoreDiagnostics();
      close();
    }
  }
}, 120000);
