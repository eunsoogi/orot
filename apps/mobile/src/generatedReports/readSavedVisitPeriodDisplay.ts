import type { RecordRepository, SqlDatabase, SqlExecutor } from '@orot/storage';
import { localEvidenceFingerprint } from '../agent/visitQuestions/evidence';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { readHealthContextReport } from '../healthEvidence/healthContext/reader';
import type { HealthContextScope } from '../healthEvidence/healthContext/scope';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';

const unavailable = { status: 'unavailable' } as const;

/** A selected saved citation opens its same typed period. Current values are
 * display-only: its original revision remains required for model reuse. */
export async function readSavedVisitPeriodDisplay({
  database,
  records,
  question,
  scope,
  current,
  signal,
}: {
  database: SqlDatabase;
  records: RecordRepository;
  question: { readonly id: string; readonly revision: string };
  scope: HealthContextScope;
  current: () => boolean;
  signal: AbortSignal;
}): Promise<EvidenceSourceReadResult> {
  if (signal.aborted || !current()) return unavailable;
  const epoch = acquireIndependentReadEpoch(database);
  if (!epoch) return unavailable;
  const owns = () => !signal.aborted && current() && epoch.current();
  try {
    return await records.transaction<EvidenceSourceReadResult>(
      async (writer, tx) => {
        if (!tx || !owns()) return unavailable;
        const row = await writer.get('visit_question', question.id);
        if (
          !row ||
          localEvidenceFingerprint(row) !== question.revision ||
          !owns()
        )
          return unavailable;
        const guarded: SqlExecutor = {
          execute(sql, bindings) {
            if (!owns()) throw new Error('Saved Visit period viewer retired.');
            return tx.execute(sql, bindings);
          },
        };
        const report = await readHealthContextReport(
          guarded,
          scope.window,
          [scope.topic],
          signal,
        );
        return owns()
          ? {
              status: 'available',
              document: { sourceKind: 'health_context_period', scope, report },
            }
          : unavailable;
      },
    );
  } catch {
    return unavailable;
  } finally {
    epoch.dispose();
  }
}
