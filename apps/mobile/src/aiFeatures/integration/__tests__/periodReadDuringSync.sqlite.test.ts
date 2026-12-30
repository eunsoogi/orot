import '../../../storage/testSupport/scopedArtifactWriterNativeFixture';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextTopic } from '../../../healthEvidence/healthContext/types';
import { createVisitHealthContext } from '../../../agent/visitQuestions/healthContext';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  beginScopedHealthRun,
  disposeScopedHealthRun,
} from '../scopedHealthRunRegistry';
import {
  changed,
  fixture,
  outside,
  request,
} from '../testSupport/scopedHealthActiveAliasFixture';

type Fixture = Awaited<ReturnType<typeof fixture>>;
const armed = /CREATE TEMP TABLE IF NOT EXISTS orot_scope_meta/;
const topics: HealthContextTopic[] = ['measurements', 'activity', 'sleep'];

/** A sync that saves a record outside the period whenever `every` statements
 * have run, and has always one more waiting. It is driven by the statement
 * count, so the outcome does not depend on the speed of the computer. A read
 * that keeps starting over reaches `limit` and is cancelled. */
function syncing(f: Fixture, every: number, limit: number, stop: () => void) {
  const seen = { statements: 0, armed: 0, writes: 0 };
  let writer: Promise<unknown> | undefined;
  const count = (sql: string) => {
    seen.statements++;
    if (armed.test(sql)) seen.armed++;
    if (seen.statements > limit) return stop();
    if (writer || seen.statements % every) return;
    const amount = 60 + (seen.writes++ % 30);
    writer = f.repository
      .put('health_observation', {
        ...outside,
        value: { kind: 'quantity', amount, unit: 'count/min' },
      })
      .then(() => {
        writer = undefined;
      });
  };
  f.sqlite.hooks.beforeStatement = count;
  f.sqlite.hooks.direct = count;
  return {
    seen,
    async end() {
      f.sqlite.hooks.beforeStatement = undefined;
      f.sqlite.hooks.direct = undefined;
      await writer;
    },
  };
}

function period(signal: AbortSignal, selected = topics) {
  const base = request(signal);
  return {
    ...base,
    input: { ...(base.input as object), topics: selected },
    resultLimit: selected.length,
    maxPayloadBytes: 1_000_000,
  };
}

async function open(
  flow: 'possibilities' | 'visit',
  f: Fixture,
  signal: AbortSignal,
) {
  if (flow === 'visit') {
    const context = createVisitHealthContext(
      f.read,
      new Map(),
      undefined,
      signal,
    );
    return {
      tool: context.tool,
      prove: async (items: readonly EvidenceReference[]) =>
        (await Promise.all(items.map(item => context.reload(item)))).every(
          Boolean,
        ),
      dispose: () => context.visitTools.disposeHealthContextProof(),
    };
  }
  const registry = new LocalEvidenceReferenceRegistry();
  beginScopedHealthRun(registry, signal);
  return {
    tool: createHealthContextTool(f.read, registry, 'disease'),
    prove: (items: readonly EvidenceReference[]) =>
      registry.revalidateEvidence(items, signal),
    dispose: () => disposeScopedHealthRun(registry, signal),
  };
}

async function scopeTables(f: Fixture) {
  const { rows } = await f.sqlite.database.execute(
    "SELECT count(*) AS n FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
  );
  return rows[0]?.n;
}

/** Work that a cancelled read had queued must end before the file closes. */
async function close(f: Fixture) {
  await f.sqlite.database.transaction(async () => {});
  f.sqlite.close();
}

describe.each(['possibilities', 'visit'] as const)('%s', flow => {
  test.each([40, 150, 600])(
    'reads and proves the period once while a sync saves every %s statements',
    async every => {
      const f = await fixture();
      const controller = new AbortController();
      const sync = syncing(f, every, 12_000, () => controller.abort());
      const run = await open(flow, f, controller.signal);
      try {
        const batch = await run.tool.search(period(controller.signal));
        if ('status' in batch) throw new Error('Expected the period.');
        expect(batch.items).toHaveLength(topics.length);
        expect(sync.seen.armed).toBe(1);
        expect(sync.seen.writes).toBeGreaterThan(0);
        // Proving again after a finished save may not chase the sync either.
        await f.repository.put('health_observation', outside);
        const before = sync.seen.statements;
        expect(await run.prove(batch.items)).toBe(true);
        expect(sync.seen.statements - before).toBeLessThan(1_000);
        expect(sync.seen.armed).toBe(1);
        expect(controller.signal.aborted).toBe(false);
      } finally {
        await sync.end();
        await run.dispose();
        expect(await scopeTables(f)).toBe(0);
        await close(f);
      }
    },
  );

  test('refuses a period whose own record changes while a sync is running', async () => {
    const f = await fixture();
    const controller = new AbortController();
    const sync = syncing(f, 40, 12_000, () => controller.abort());
    const run = await open(flow, f, controller.signal);
    try {
      const batch = await run.tool.search(period(controller.signal));
      if ('status' in batch) throw new Error('Expected the period.');
      await f.repository.put('health_observation', changed);
      expect(await run.prove(batch.items)).toBe(false);
      expect(controller.signal.aborted).toBe(false);
    } finally {
      await sync.end();
      await run.dispose();
      await close(f);
    }
  });

  test('a cancelled read leaves nothing behind and the next request answers', async () => {
    const f = await fixture();
    const first = new AbortController();
    // The limit falls inside the first read, after its triggers are armed.
    const sync = syncing(f, 40, 500, () => first.abort());
    const cancelled = await open(flow, f, first.signal);
    const next = new AbortController();
    try {
      const outcome = await cancelled.tool
        .search(period(first.signal))
        .then(batch => ('status' in batch ? 'refused' : 'answered'))
        .catch(() => 'refused');
      expect(first.signal.aborted).toBe(true);
      expect(outcome).toBe('refused');
      expect(sync.seen.armed).toBe(1);
      await sync.end();
      await cancelled.dispose();
      expect(await scopeTables(f)).toBe(0);
      const run = await open(flow, f, next.signal);
      const again = syncing(f, 40, 12_000, () => next.abort());
      const batch = await run.tool.search(period(next.signal));
      if ('status' in batch) throw new Error('Expected the period.');
      expect(batch.items).toHaveLength(topics.length);
      expect(again.seen.armed).toBe(1);
      await again.end();
      await run.dispose();
      expect(await scopeTables(f)).toBe(0);
    } finally {
      await close(f);
    }
  });
});
