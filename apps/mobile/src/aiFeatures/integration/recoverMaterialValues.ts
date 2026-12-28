import type { EvidenceItem } from '@orot/agent-runtime';
import { chunkStructuredRecord, STRUCTURED_RECORD_KINDS } from '@orot/rag';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { EvidenceSourceDocument } from './evidenceSourceDocument';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import { healthContextValues } from './healthContextEvidence';
import { healthSourceSemantics } from './healthSourceSemantics';
import { readableMaterialText, rememberMaterialValues } from './materialValues';

type Period = Extract<
  EvidenceSourceDocument,
  { sourceKind: 'health_context_period' }
>;

/** Object order can change when a protected request is read back. */
function sameText(left: string, right: string) {
  if (left === right) return true;
  const [first, second] = [left, right].map(text => {
    const separator = text.indexOf(': ');
    try {
      return (
        text.slice(0, separator) +
        stableJson(JSON.parse(text.slice(separator + 2)))
      );
    } catch {
      return text;
    }
  });
  return first === second;
}

/** A request that is read back brings only its text. Its source was just read
 * again, so keep the typed values of that same source for the checks. */
export function recoverPeriodValues(
  item: EvidenceItem,
  { scope, report }: Period,
  registry: LocalEvidenceReferenceRegistry,
) {
  const forms = (
    [
      ['summary', false],
      ['summary', true],
      ['weekly', false],
      ['daily', false],
    ] as const
  ).map(([detail, compact]) =>
    registry.redactText(healthContextValues(scope, report, detail, compact)),
  );
  const typed =
    forms.find(form => sameText(readableMaterialText(form), item.content)) ??
    // A requested calculation is not repeated here; the summary holds the rest.
    forms[0]!;
  if (readableMaterialText(item.content) === item.content)
    rememberMaterialValues(item.content, typed);
}

export function recoverRecordValues(
  item: EvidenceItem,
  records: readonly LocalHealthEvidenceRecord[],
  registry: LocalEvidenceReferenceRegistry,
) {
  for (const entry of records) {
    if (
      !item.content.startsWith(`${entry.kind}: `) ||
      !(STRUCTURED_RECORD_KINDS as readonly string[]).includes(entry.kind)
    )
      continue;
    const chunk = chunkStructuredRecord(
      entry.kind as (typeof STRUCTURED_RECORD_KINDS)[number],
      entry.record as never,
    );
    const semantics = healthSourceSemantics(entry);
    const typed = registry.redactText(
      chunk.text +
        (semantics ? `\nsourceSemantics: ${stableJson(semantics)}` : ''),
    );
    if (readableMaterialText(typed) === item.content)
      rememberMaterialValues(item.content, typed);
  }
}
