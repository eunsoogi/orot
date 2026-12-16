import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { openSqliteTestDatabase } from '../../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { bindHealthContextTool } from '../../../../aiFeatures/integration/bindHealthContextTool';
import { LocalEvidenceReferenceRegistry } from '../../../../aiFeatures/integration/evidenceRegistry';
import { createLocalEvidenceData } from '../../../localEvidenceData';
import { HEALTH_CONTEXT_TOPICS } from '../../types';
import {
  installHealthToolProbe,
  now,
  type HealthToolProbe,
} from './healthToolProbe';
import {
  healthToolCallTimeline,
  type HealthToolCallTimeline,
} from './healthToolTimeline';
import {
  buildSyntheticHealthDatabase,
  type SyntheticHealthRowCounts,
} from './syntheticHealthFixture';
import {
  SYNTHETIC_HEALTH_END_AT,
  SYNTHETIC_HEALTH_TIME_ZONE,
} from './syntheticHealthShapes';

const fs = require('node:fs') as {
  mkdirSync(path: string, options: { recursive: boolean }): void;
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { join, resolve } = require('node:path') as {
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
};
const { createHash } = require('node:crypto') as {
  createHash(algorithm: 'sha256'): {
    update(value: string): { digest(encoding: 'hex'): string };
  };
};

declare const __dirname: string;

/** The repository's ignored test temporary area. Fixture databases live
 * only here and are removed when the measurement ends. */
export const HEALTH_TOOL_FIXTURE_ROOT = resolve(
  __dirname,
  '../../../../../../../.cache/test-tmp',
);

export interface HealthToolCallResult extends HealthToolCallTimeline {
  /** Digest of the whole returned batch: items with contents and revisions,
   * coverage and conflicts. Later
   * changes can compare it with main to show byte-identical tool output. */
  readonly outputSha256: string;
  readonly itemCount: number;
  /** Distinct closed diagnostic tokens seen during the call. */
  readonly diagnosticTokens: readonly string[];
}

export interface HealthToolRun {
  readonly first: HealthToolCallResult;
  readonly second: HealthToolCallResult;
}

/** One follow-up call a minute later, as a person asking again would cause. */
const SECOND_CALL_DELAY_MS = 60_000;

/** Open a fresh synthetic database of one size in the test temporary area. */
export async function withSyntheticHealthDatabase<T>(
  days: number,
  work: (
    database: ReturnType<typeof openSqliteTestDatabase>['database'],
    rows: SyntheticHealthRowCounts,
    directory: string,
  ) => Promise<T>,
): Promise<T> {
  fs.mkdirSync(HEALTH_TOOL_FIXTURE_ROOT, { recursive: true });
  const directory = fs.mkdtempSync(
    join(HEALTH_TOOL_FIXTURE_ROOT, 'health-tool-'),
  );
  const opened = openSqliteTestDatabase(join(directory, 'synthetic.sqlite'));
  try {
    return await work(
      opened.database,
      await buildSyntheticHealthDatabase(opened.database, days),
      directory,
    );
  } finally {
    opened.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

/** Bind once per call to a new registry but keep the same production reader.
 * The benchmark and boundary tests observe the same search and counters. */
export function createHealthToolCaller(probe: HealthToolProbe) {
  const data = createLocalEvidenceData(probe.database);
  const resolveWindow = data.resolveHealthContextWindow!;
  return async (
    endAt: string,
    input: EvidenceSearchRequest['input'] = {},
    timeZone = SYNTHETIC_HEALTH_TIME_ZONE,
    signal?: AbortSignal,
  ) => {
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = bindHealthContextTool(
      {
        readHealthContext: data.readHealthContext,
        // Production passes the current instant and device zone. Fix both
        // so every run reads the same synthetic history and calendar.
        resolveHealthContextWindow: callerSignal =>
          resolveWindow(callerSignal, endAt, timeZone),
      },
      registry,
      'rag',
    )!;
    probe.reset();
    const start = now();
    const batch = await tool.search({
      input,
      executionLimits: 'unbounded',
      operationRunId: 'synthetic-latency',
      operationKey: 'health-context',
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 65_536,
      signal: signal ?? new AbortController().signal,
    });
    const end = now();
    if ('status' in batch) throw new Error('Expected a health context batch.');
    const timeline = healthToolCallTimeline(
      probe.events,
      start,
      end,
      HEALTH_CONTEXT_TOPICS,
      probe.calendarEnumerations(),
    );
    return { batch, registry, timeline };
  };
}

/** One cold production composition: the app's local evidence data owner,
 * the Conversation-bound tool and evidence registration, default input. A
 * second identical call follows in the same process with unchanged data. */
export async function runHealthToolCalls(
  raw: ReturnType<typeof openSqliteTestDatabase>['database'],
): Promise<HealthToolRun> {
  const probe = installHealthToolProbe(raw);
  try {
    const measure = createHealthToolCaller(probe);
    const call = async (endAt: string): Promise<HealthToolCallResult> => {
      const { batch, timeline } = await measure(endAt);
      return {
        ...timeline,
        itemCount: batch.items.length,
        diagnosticTokens: [
          ...new Set(
            probe.events.flatMap(event =>
              event.kind === 'mark' ? [event.token] : [],
            ),
          ),
        ].sort(),
        outputSha256: createHash('sha256')
          .update(JSON.stringify(batch))
          .digest('hex'),
      };
    };
    const first = await call(SYNTHETIC_HEALTH_END_AT);
    const second = await call(
      new Date(
        Date.parse(SYNTHETIC_HEALTH_END_AT) + SECOND_CALL_DELAY_MS,
      ).toISOString(),
    );
    return { first, second };
  } finally {
    probe.dispose();
  }
}
