import {
  VisitQuestionHealthContextSourceSchema,
  type VisitQuestion,
} from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  readVisitQuestionRevision,
  type RecordRepository,
  type RecordWriter,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { localEvidenceFingerprint } from '../agent/visitQuestions/evidence';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { isValidSavedVisitQuestion } from '../aiFeatures/integration/savedVisitQuestionValidation';
import { readHealthContextReport } from '../healthEvidence/healthContext/reader';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import {
  acquireIndependentReadEpoch,
  protectedSqlRead,
} from '../storage/protectedReadEpoch';
import { readStoredVisitPeriodStatus } from '../storage/legacyVisitPeriodQuarantine';
import { savedVisitPeriodId } from '../aiFeatures/integration/savedVisitQuestionHealthContext';

type ProtectedVisitPeriod = {
  readonly database: SqlDatabase;
  readonly records: RecordRepository;
  readonly current: () => boolean;
  readonly signal: AbortSignal;
};

const unavailable = { status: 'unavailable' } as const;

async function withReadOnlyVisitPeriod<T>(
  { database, records, current, signal }: ProtectedVisitPeriod,
  read: (
    repo: RecordWriter,
    sql: SqlExecutor,
    owns: () => boolean,
  ) => Promise<T | undefined>,
): Promise<T | undefined> {
  if (signal.aborted || !current()) return;
  const epoch = acquireIndependentReadEpoch(database);
  if (!epoch) return;
  const owns = () => !signal.aborted && current() && epoch.current();
  try {
    const result = await records.transaction(async (repo, tx) => {
      if (!tx || !owns()) return;
      return read(
        repo,
        {
          execute(sql, bindings) {
            if (!owns() || !protectedSqlRead(sql))
              throw new Error('Saved Visit period is not readable.');
            return tx.execute(sql, bindings);
          },
        },
        owns,
      );
    });
    return owns() ? result : undefined;
  } catch {
    return;
  } finally {
    epoch.dispose();
  }
}

function hasLocalPeriod(question: VisitQuestion) {
  return Boolean(
    question.healthContextSources?.length &&
    !question.generatedArtifactSources?.length,
  );
}

/** Keep a metadata-only hint for each already-settled stored question.
 * The legacy body path can succeed or fail unchanged, regardless of these hints.
 * Never let its existing write-on-open grant a new period action to that read. */
export function captureSettledVisitRecordsPeriods(
  input: ProtectedVisitPeriod & {
    turnId: string;
    versions: ReadonlyMap<string, string>;
  },
) {
  return withReadOnlyVisitPeriod(input, async (repo, sql, owns) => {
    const periods = new Map<string, string>();
    for (const [id, version] of input.versions) {
      if (!owns()) return;
      const row = await repo.get('visit_question', id);
      if (!row || row.appointmentId !== input.turnId || !hasLocalPeriod(row))
        continue;
      if (
        (await readVisitQuestionRevision(sql, id)) === version &&
        (await readStoredVisitPeriodStatus(sql, id, fingerprint(row))) ===
          'current'
      )
        periods.set(id, localEvidenceFingerprint(row));
    }
    return periods;
  });
}

type PeriodSource = {
  target: Readonly<{ id: string; revision: string }>;
  exact: (
    repo: RecordWriter,
    sql: SqlExecutor,
    signal: AbortSignal,
  ) => Promise<VisitQuestion | undefined>;
};

async function resolvePeriod(
  input: PeriodSource,
  repo: RecordWriter,
  sql: SqlExecutor,
  signal: AbortSignal,
) {
  const question = await input.exact(repo, sql, signal);
  if (
    !question ||
    !hasLocalPeriod(question) ||
    !isValidSavedVisitQuestion(question)
  )
    return;
  if (
    (await readStoredVisitPeriodStatus(
      sql,
      question.id,
      fingerprint(question),
    )) !== 'current'
  )
    return;
  // Transcript corrections can invalidate the selected saved question without
  // replacing its payload. Check only it and its own direct spans, not siblings.
  const invalidated = await sql.execute(
    `SELECT 1 FROM transcript_artifact_staleness
     WHERE (artifact_kind = 'visit_question' AND artifact_id = ?)
        OR (artifact_kind = 'evidence_span' AND artifact_id IN (SELECT value FROM json_each(?)))
     LIMIT 1`,
    [question.id, JSON.stringify(question.evidenceSpanIds)],
  );
  if (invalidated.rows.length) return;
  let matched: ReturnType<typeof parseHealthContextScope>;
  for (const raw of question.healthContextSources ?? []) {
    const saved = VisitQuestionHealthContextSourceSchema.safeParse(raw);
    if (!saved.success || saved.data.revision !== input.target.revision)
      continue;
    const scope = parseHealthContextScope(saved.data.scope);
    if (scope && savedVisitPeriodId(scope) === input.target.id) {
      if (matched) return;
      matched = scope;
    }
  }
  return matched;
}

/** Reopen just the selected current row, when the child is owned. No group
 * restore, new grants, stored policy writes, or source calculation at admission. */
export async function openSavedVisitRecordsPeriod(
  input: ProtectedVisitPeriod & PeriodSource,
) {
  const scope = await withReadOnlyVisitPeriod(input, (repo, sql) =>
    resolvePeriod(input, repo, sql, input.signal),
  );
  if (!scope || input.signal.aborted || !input.current()) return;
  const reference: EvidenceReference = {
    sourceKind: 'personal_record',
    sourceId: input.target.id,
    sourceRevision: input.target.revision,
    evidenceId: input.target.id,
    evidenceRevision: input.target.revision,
    locator: { ...scope, window: { ...scope.window } },
    effectiveTime: null,
    reviewState: 'unknown',
  };
  return {
    reference,
    ownerCurrent: input.current,
    unrelatedNotice: undefined,
    async read(signal: AbortSignal): Promise<EvidenceSourceReadResult> {
      const document = await withReadOnlyVisitPeriod(
        {
          ...input,
          signal,
          current: () => !input.signal.aborted && input.current(),
        },
        async (repo, sql, owns) => {
          const current = await resolvePeriod(input, repo, sql, signal);
          if (!current || !owns()) return;
          const report = await readHealthContextReport(
            sql,
            current.window,
            [current.topic],
            signal,
          );
          return {
            sourceKind: 'health_context_period' as const,
            scope: current,
            report,
          };
        },
      );
      return document ? { status: 'available', document } : unavailable;
    },
  };
}
