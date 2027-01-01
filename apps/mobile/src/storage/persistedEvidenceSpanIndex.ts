import type { SqlExecutor } from '@orot/storage';

type Reference = { readonly kind: string; readonly id: string };

/** A persisted span is owned by its exact document and span ID, not the
 * document alone or an unrelated memory with the same raw ID. */
export async function missingPersistedEvidenceSpans(
  tx: SqlExecutor,
  references: readonly Reference[],
): Promise<ReadonlySet<string>> {
  const spans = references
    .filter(reference => reference.kind === 'persisted_evidence_span')
    .map(reference => reference.id);
  if (!spans.length) return new Set();
  const { rows } = await tx.execute(
    `SELECT value AS identity FROM json_each(?) AS requested WHERE NOT EXISTS (
      SELECT 1 FROM evidence_spans WHERE id=json_extract(requested.value,'$[1]')
        AND json_extract(payload_json,'$.sourceRecordId')=json_extract(requested.value,'$[0]')
    )`,
    [JSON.stringify([...new Set(spans)])],
  );
  return new Set(
    rows.flatMap(row =>
      typeof row.identity === 'string' ? [row.identity] : [],
    ),
  );
}
