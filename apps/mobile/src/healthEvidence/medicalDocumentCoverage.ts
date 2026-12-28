import { STORAGE_TABLES } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import {
  candidateScopeCondition,
  currentEvidenceCondition,
  evidenceQueryTerms,
} from './evidenceCandidateScope';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import { documentInPeriod } from './evidencePeriodCondition';
import type { LocalHealthEvidenceRecord } from './localEvidenceQueries';
import { medicalDocumentAdmission } from './medicalDocumentMatch';

/**
 * Explains why imported medical documents did or did not reach a feature's
 * generation input. An unreadable stored row fails the whole read instead
 * (reported as a retrieval failure), and documents without extractable text
 * are refused at import, so neither needs a note here. Notes describe counts and reasons only; they never quote
 * document text, so unrelated documents are not pulled into the provider input.
 */
export interface MedicalDocumentCoverage {
  readonly notes: readonly string[];
}

const spans = STORAGE_TABLES.evidence_span.table;
const sources = STORAGE_TABLES.source_record.table;

/** Counts distinct documents that match the query but whose confirmed exam date lies outside the period. */
async function countOutsidePeriod(
  executor: SqlExecutor,
  query: string,
  scope: EvidenceCandidateScope,
): Promise<number> {
  const range = scope.timeRange;
  // The same admission rule as ranked search, so the count names only documents
  // the feature would otherwise have admitted.
  if (!range || !query.trim()) return 0;
  const admission = medicalDocumentAdmission(query, evidenceQueryTerms(query));
  const inside = documentInPeriod(range, scope.localDays);
  const result = await executor.execute(
    `SELECT count(DISTINCT json_extract(r.payload_json, '$.sourceRecordId')) AS total
     FROM ${spans} r JOIN ${sources} parent
       ON parent.id = json_extract(r.payload_json, '$.sourceRecordId')
     WHERE ${currentEvidenceCondition('evidence_span')}
       AND json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'
       AND r.effective_at IS NOT NULL
       AND NOT ${inside.sql}
       AND ${admission.sql}`,
    [...inside.parameters, ...admission.parameters],
  );
  const total = result.rows[0]?.total;
  return typeof total === 'number' && Number.isSafeInteger(total) ? total : 0;
}

/** Whether this read would have admitted a document that has no confirmed exam
 * date. The document takes no part in the read itself. */
async function undatedDocumentMatches(
  executor: SqlExecutor,
  query: string,
  { selection, documentBrowse, sourceIds }: EvidenceCandidateScope,
): Promise<boolean> {
  const scope = candidateScopeCondition('evidence_span', {
    selection: 'medical_documents',
    ...(sourceIds && { sourceIds }),
  });
  const browse = selection === 'medical_documents' && documentBrowse === true;
  const admission = browse
    ? undefined
    : medicalDocumentAdmission(query, evidenceQueryTerms(query));
  const { rows } = await executor.execute(
    `SELECT 1 FROM ${spans} r
     WHERE ${scope.sql} AND r.effective_at IS NULL${
       admission ? ` AND ${admission.sql}` : ''
     } LIMIT 1`,
    [...scope.parameters, ...(admission?.parameters ?? [])],
  );
  return rows.length > 0;
}

/** Builds user-readable reasons for document inclusion limits in this read. */
export async function readMedicalDocumentCoverage(
  executor: SqlExecutor,
  input: {
    readonly query: string;
    readonly scope?: EvidenceCandidateScope;
    readonly documentCount: number;
    readonly admitted: readonly LocalHealthEvidenceRecord[];
  },
): Promise<MedicalDocumentCoverage> {
  if (input.documentCount === 0) return { notes: [] };
  const notes: string[] = [];
  if (input.scope?.selection === 'health_overview') {
    notes.push(
      '건강 개요 보기에는 가져온 의료 문서가 포함되지 않아요. 문서는 관련 주제로 따로 검색해야 해요.',
    );
    return { notes };
  }
  if (input.scope?.timeRange) {
    const outside = await countOutsidePeriod(
      executor,
      input.query,
      input.scope,
    );
    if (outside > 0)
      notes.push(
        `검사일이 요청한 기간 밖인 관련 의료 문서 ${outside}건은 반영하지 않았어요.`,
      );
    if (input.scope.localDays) {
      if (await undatedDocumentMatches(executor, input.query, input.scope))
        notes.push(
          '검사일이 확인되지 않은 의료 문서는 기간 안인지 알 수 없어 반영하지 않았어요.',
        );
    } else if (
      input.admitted.some(
        entry => entry.kind === 'evidence_span' && !entry.record.effectiveAt,
      )
    )
      notes.push(
        '검사일이 확인되지 않은 의료 문서는 기간 안인지 알 수 없어 검사일 미확인으로 표시했어요.',
      );
  }
  return { notes };
}
