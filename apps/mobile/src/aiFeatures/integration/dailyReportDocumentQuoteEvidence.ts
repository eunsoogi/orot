import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import type { ReportModelFact } from './dailyReportModelAnalysis';

/** Stable ordinals from the already owned preparation. An imported document's
 * metadata is a placeholder, not a reading. Short excerpts already present
 * in the approved facts are distinct from these still-deferred positions. */
export function dailyQuoteUnavailableSlots(
  deferred: Iterable<number>,
  snapshot: {
    values: readonly LocalHealthEvidenceRecord[];
    groups: readonly (readonly number[])[];
  },
) {
  const slots = new Set(deferred);
  snapshot.groups.forEach(([position, ...rest], index) => {
    const row = position === undefined ? undefined : snapshot.values[position];
    if (
      rest.length === 0 &&
      row?.kind === 'source_record' &&
      row.record.sourceKind === 'medical_document'
    )
      slots.add(index);
  });
  return slots;
}

/** Only an exact completed empty quotation enters the negative binding path.
 * Neither same-source siblings nor a bare parent from a different import can
 * be promoted to evidence. Keep their original ordinal and safe metadata. */
export function settleDailyQuoteEvidence(
  projected: Map<number, string>,
  evidence: readonly ReportModelFact[],
  unavailable: ReadonlySet<number>,
  quotedIndex: number,
  quotes: readonly string[],
): readonly ReportModelFact[] | undefined {
  const metadata = projected.get(quotedIndex);
  if (metadata === undefined) return;
  const noQuote = quotes.length === 0;
  const blocked = (index: number) =>
    noQuote && (index === quotedIndex || unavailable.has(index));
  if (
    noQuote &&
    !evidence.some(
      (fact, index) =>
        fact.role === 'evidence' &&
        !fact.unavailableAsEvidence &&
        !blocked(index),
    )
  )
    return;

  const noEvidence = { selectableAsEvidence: false } as const;
  if (noQuote)
    for (const index of unavailable) {
      if (index === quotedIndex) continue;
      const text = projected.get(index) ?? evidence[index]?.text;
      if (text !== undefined)
        projected.set(index, text + '\\n' + JSON.stringify(noEvidence));
    }
  const selected =
    metadata +
    '\\n' +
    JSON.stringify({
      exactExcerptQuotes: quotes,
      ...(noQuote ? noEvidence : {}),
    });
  projected.set(quotedIndex, selected);
  return evidence.map((fact, index) =>
    index === quotedIndex || blocked(index)
      ? {
          ...fact,
          text: projected.get(index)!,
          ...(blocked(index) ? { unavailableAsEvidence: true as const } : {}),
        }
      : fact,
  );
}
