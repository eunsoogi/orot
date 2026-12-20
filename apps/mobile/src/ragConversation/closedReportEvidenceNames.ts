import type { TaskResponderInput } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { withoutExactPossibilityQuotations } from './possibilityEvidenceIdentifierProse';
import { isObject } from './taskHistory';
import { projectClosedReportEvidenceWire } from './closedReportEvidenceWire';

const labels = {
  medications: '〈복약 기록〉',
  measurements: '〈측정 기록〉',
  activity: '〈활동 기록〉',
  sleep: '〈수면 기록〉',
  symptoms: '〈증상 기록〉',
};
export type ClosedEvidenceName = {
  readonly id: string;
  readonly source: string;
  readonly name: string;
};

const shapedHandle = /〈(?:[^〈〉\n]{0,32}기록|기록 [0-9]{1,12})〉/gu;

/** The projection is presentation only: all normal reference validation
 * continues against the frozen canonical graph evidence, not these names. */
export function createClosedReportEvidenceNames(
  input: TaskResponderInput,
  resolve: LocalEvidenceIdentityResolver,
  recoverOnStructuredCorrection = false,
) {
  if (!input.evidence.items.length || input.evidence.conflicts.length) return;
  const rows: ClosedEvidenceName[] = [];
  const opaque = new Set<string>();
  for (const item of input.evidence.items) {
    const original = resolve(item);
    const scope = parseHealthContextScope(original?.locator);
    if (
      item.sourceKind !== 'personal_record' ||
      !scope ||
      original?.sourceKind !== 'personal_record' ||
      !original.sourceRevision ||
      !original.evidenceRevision ||
      !item.evidenceId ||
      !item.sourceId
    )
      return;
    const name = labels[scope.topic];
    if (
      rows.some(
        row =>
          row.id === item.evidenceId ||
          row.source === item.sourceId ||
          row.name === name,
      )
    )
      return;
    rows.push(
      Object.freeze({ id: item.evidenceId, source: item.sourceId, name }),
    );
    for (const id of [
      item.evidenceId,
      item.sourceId,
      item.evidenceRevision,
      item.sourceRevision,
      original.evidenceId,
      original.sourceId,
      original.evidenceRevision,
      original.sourceRevision,
    ]) {
      if (id) opaque.add(id);
    }
  }
  Object.freeze(rows);
  const canonical = (value: unknown[]) => {
    const result: string[] = [];
    for (const label of value) {
      const row = rows.find(item => item.name === label);
      if (!row || result.includes(row.id)) return;
      result.push(row.id);
    }
    return result;
  };
  // Only replicate an absent redundant container from exact typed aliases.
  // The original envelope and report validators still own acceptance.
  const recover = (envelope: Record<string, unknown>, body: unknown) => {
    if (
      'citations' in envelope ||
      Reflect.ownKeys(envelope).length !== 2 ||
      !Object.hasOwn(envelope, 'type') ||
      !Object.hasOwn(envelope, 'value') ||
      !isObject(body) ||
      !Object.hasOwn(body, 'answerKind') ||
      body.answerKind !== 'grounded' ||
      !Object.hasOwn(body, 'supportingEvidenceIds') ||
      !Array.isArray(body.supportingEvidenceIds) ||
      body.supportingEvidenceIds.length === 0
    )
      return;
    return canonical(body.supportingEvidenceIds);
  };
  return {
    projectRequest: projectClosedReportEvidenceWire(rows, [...opaque]),
    canonicalizeResult(value: unknown, structuredCorrection = false) {
      if (!isObject(value) || value.type !== 'result') return value;
      const body = value.value;
      const recoverOuter =
        recoverOnStructuredCorrection && structuredCorrection;
      if (
        recoverOuter &&
        'citations' in value &&
        !Object.hasOwn(value, 'citations')
      )
        return;
      const outer = value.citations;
      const citations = Array.isArray(outer)
        ? canonical(outer)
        : recoverOuter
          ? recover(value, body)
          : undefined;
      if (!citations) return Array.isArray(outer) ? undefined : value;
      if (!isObject(body) || body.answerKind !== 'grounded')
        return { ...value, citations };
      const supporting = Array.isArray(body.supportingEvidenceIds)
        ? canonical(body.supportingEvidenceIds)
        : undefined;
      if (Array.isArray(body.supportingEvidenceIds) && !supporting) return;
      if (isObject(body.answer)) {
        const quotedSources = input.evidence.items.filter(item =>
          citations.includes(item.evidenceId),
        );
        for (const text of Object.values(body.answer)) {
          if (typeof text !== 'string') continue;
          // Use the same stock exact-quotation proof for both alias guards.
          const unquoted = withoutExactPossibilityQuotations(
            text,
            quotedSources,
          );
          for (const match of unquoted.matchAll(shapedHandle)) {
            const selected = rows.find(row => row.name === match[0]);
            if (
              !selected ||
              !citations.includes(selected.id) ||
              !supporting?.includes(selected.id)
            )
              return;
          }
        }
      }
      return {
        ...value,
        citations,
        value: {
          ...body,
          ...(supporting && { supportingEvidenceIds: supporting }),
        },
      };
    },
  };
}
