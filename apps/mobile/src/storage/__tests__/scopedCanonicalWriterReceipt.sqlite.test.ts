import { conversationPreviewBoundaryUpdateSql } from '../scopedCanonicalWriterStatements';
import { prepareUnrelatedReportWrites } from '../../aiFeatures/integration/testSupport/unrelatedReportWrites';
import { scopedPatternStockAdditionalRules } from '../../healthEvidence/healthContext/scopedPatternStockIrrelevantTables';
import { admitScopedCanonicalWriter } from '../scopedCanonicalWriterAdmission';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  canonicalFixture,
  rules,
} from '../testSupport/scopedDerivedCounterFixture';
import {
  arm,
  check,
  inside,
  observation,
} from '../testSupport/scopedMutationWitnessFixture';
import type { SqlDatabase } from '@orot/storage';

/** Exercise the stock raw comparison owner and its exact native rules, not a
 * fixture whitelist. The two canonical writers use the same database owner. */
async function armRawComparison(database: SqlDatabase) {
  const relevant = rules.filter(rule => rule.kind === 'relevant');
  const result: {
    extra?: Awaited<ReturnType<typeof scopedPatternStockAdditionalRules>>;
  } = {};
  await database.transaction(async tx => {
    result.extra = await scopedPatternStockAdditionalRules(tx, relevant);
  });
  if (!result.extra) throw Error('Expected canonical scope rules.');
  return arm(database, [...relevant, ...result.extra]);
}

test.each(['completion', 'memory', 'covered ABA'] as const)(
  'a real canonical writer is independent only while the original raw evidence remains current: %s',
  async mode => {
    const f = await canonicalFixture();
    try {
      const write = await prepareUnrelatedReportWrites(f.database);
      const a = await armRawComparison(f.database);
      try {
        if (mode === 'memory') await write.memory();
        else await write.turn();
        expect(await check(a, f.database)).toBe('current');
        if (mode === 'covered ABA') {
          await f.repository.put(
            'health_observation',
            observation(inside.id, inside.effectiveAt, 99),
          );
          await f.repository.put('health_observation', inside);
          expect(
            await f.repository.get('health_observation', inside.id),
          ).toEqual(inside);
          expect(await check(a, f.database)).toBe('changed');
        }
      } finally {
        await a.witness.dispose();
      }
    } finally {
      f.close();
    }
  },
);

test.each([
  'direct',
  'wrong key',
  'same-key noncanonical update',
  'foreign connection',
  'prior event',
] as const)(
  'an unproved actual memory row event cannot borrow a canonical writer receipt: %s',
  async mode => {
    const f = await canonicalFixture();
    try {
      const write = await prepareUnrelatedReportWrites(f.database);
      await write.memory();
      const { rows } = await f.database.execute(
        'SELECT id FROM agent_memory_records',
      );
      expect(rows).toHaveLength(1);
      const memoryId = String(rows[0]!.id);
      const a = await armRawComparison(f.database);
      const change =
        "UPDATE agent_memory_records SET record_json=json_set(record_json,'$.importance',0.125) WHERE id=?";
      try {
        if (mode === 'wrong key' || mode === 'same-key noncanonical update') {
          await f.database.transaction(async tx => {
            await admitScopedCanonicalWriter(tx, {
              kind: 'memory-write',
              writes: [
                {
                  id: mode === 'wrong key' ? 'not-the-actual-memory' : memoryId,
                  operation: 'upsert',
                },
              ],
            });
            await tx.execute(change, [memoryId]);
          });
        } else if (mode === 'foreign connection') {
          f.sibling.exec(
            "UPDATE agent_memory_records SET record_json=json_set(record_json,'$.importance',0.125)",
          );
        } else await f.database.execute(change, [memoryId]);
        if (mode === 'prior event') await write.turn();
        expect(await check(a, f.database)).toBe('unavailable');
      } finally {
        await a.witness.dispose();
      }
    } finally {
      f.close();
    }
  },
);

test('the failed canonical completion rolls back its row and never lends authority to a later raw write', async () => {
  const f = await canonicalFixture();
  try {
    const write = await prepareUnrelatedReportWrites(f.database);
    const storage = createConversationArtifactStorage(f.database);
    await storage.currentGeneration();
    const a = await armRawComparison(f.database);
    let inserted = false;
    try {
      f.hooks.beforeStatement = sql => {
        if (sql.startsWith('INSERT INTO conversation_artifacts '))
          inserted = true;
      };
      f.hooks.beforeCommit = () => {
        if (inserted) throw Error('synthetic completion commit rejection');
      };
      await expect(write.turn()).rejects.toThrow(
        'synthetic completion commit rejection',
      );
      expect(inserted).toBe(true);
      delete f.hooks.beforeStatement;
      delete f.hooks.beforeCommit;
      expect(await storage.read('unrelated-completion')).toBeNull();
      expect(await storage.listCompletionIdentities()).toEqual([]);
      const changed = await f.database.execute(
        "UPDATE conversation_requests SET status='cancelled' WHERE id='unrelated-completion'",
      );
      expect(changed.rowsAffected).toBe(1);
      expect(await check(a, f.database)).toBe('unavailable');
    } finally {
      delete f.hooks.beforeStatement;
      delete f.hooks.beforeCommit;
      await a.witness.dispose();
    }
  } finally {
    f.close();
  }
});

test.each([
  'wrong session',
  'wrong request transition',
  'same-status changed question',
] as const)(
  'a same-key raw request mutation is not an admitted canonical completion: %s',
  async mode => {
    const f = await canonicalFixture();
    try {
      await prepareUnrelatedReportWrites(f.database);
      const a = await armRawComparison(f.database);
      try {
        await f.database.transaction(async tx => {
          await admitScopedCanonicalWriter(tx, {
            kind: 'conversation-completion',
            sessionId:
              mode === 'wrong session'
                ? 'not-the-active-session'
                : 'unrelated-conversation',
            sessionVersion: 0,
            requestId: 'unrelated-completion',
            artifactId: 'unrelated-completion',
          });
          const changed = await tx.execute(
            mode === 'same-status changed question'
              ? "UPDATE conversation_requests SET status='completed', question='Changed synthetic question' WHERE id='unrelated-completion' AND status='active'"
              : "UPDATE conversation_requests SET preview_boundary=preview_boundary+1 WHERE id='unrelated-completion'",
          );
          expect(changed.rowsAffected).toBe(1);
        });
        expect(await check(a, f.database)).toBe('unavailable');
      } finally {
        await a.witness.dispose();
      }
    } finally {
      f.close();
    }
  },
);

test('the genuine active preview boundary is independent without granting completion or arbitrary request writes', async () => {
  const f = await canonicalFixture();
  try {
    await prepareUnrelatedReportWrites(f.database);
    const storage = createConversationArtifactStorage(f.database);
    await storage.currentGeneration();
    const a = await armRawComparison(f.database);
    const lease = {
      requestId: 'unrelated-completion',
      sessionId: 'unrelated-conversation',
      sessionVersion: 0,
    };
    try {
      expect(await storage.invalidatePreview(lease)).toBe(1);
      expect(await check(a, f.database)).toBe('current');
      await f.database.transaction(async tx => {
        await admitScopedCanonicalWriter(tx, {
          kind: 'conversation-completion',
          ...lease,
          artifactId: lease.requestId,
        });
        const changed = await tx.execute(conversationPreviewBoundaryUpdateSql, [
          2,
          lease.requestId,
        ]);
        expect(changed.rowsAffected).toBe(1);
      });
      expect(await check(a, f.database)).toBe('unavailable');
      expect(await storage.listCompletionIdentities()).toEqual([]);
    } finally {
      await a.witness.dispose();
    }
  } finally {
    f.close();
  }
});
