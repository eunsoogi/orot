import { compareTimestamps } from '@orot/domain';
import {
  parseRecord,
  type RecordKind,
  type SqlExecutor,
  type SqlValue,
} from '@orot/storage';
import {
  fingerprint,
  stableJson,
} from '../../aiFeatures/integration/evidenceUtils';
import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import type {
  ScopedEvidenceGroup,
  ScopedEvidenceMember,
} from './scopedEvidenceProof';

export const scopedPhysicalColumns =
  'r.id, r.effective_at, r.recorded_at, r.ingested_at, r.payload_json';

function sameTime(value: string | undefined, raw: unknown) {
  return value === undefined
    ? raw === null
    : typeof raw === 'string' && compareTimestamps(value, raw) === 0;
}

/** Transaction-local collector. A missing group is not a proof of emptiness. */
export class ScopedHealthMembers {
  readonly groups = new Map<string, ScopedEvidenceGroup>();
  private readonly retired = new Set<string>();
  constructor(readonly signal: AbortSignal) {}

  add(group: ScopedEvidenceGroup | undefined) {
    if (!group || this.retired.has(group.key)) return;
    if (this.groups.has(group.key)) {
      this.groups.delete(group.key);
      this.retired.add(group.key);
      return;
    }
    this.groups.set(group.key, group);
  }

  async read(
    tx: SqlExecutor,
    key: string,
    kind: RecordKind,
    sql: string,
    parameters: readonly SqlValue[],
    expectedIds?: ReadonlySet<string>,
  ) {
    if (this.retired.has(key)) return;
    if (this.groups.has(key)) {
      this.groups.delete(key);
      this.retired.add(key);
      return;
    }
    try {
      const { rows } = await readSelectedEvidenceRows(
        tx,
        `SELECT * FROM (${sql}) ORDER BY id`,
        parameters,
        this.signal,
      );
      const members: ScopedEvidenceMember[] = [];
      const ids = new Set<string>();
      for (const row of rows) {
        if (
          this.signal.aborted ||
          typeof row.id !== 'string' ||
          typeof row.payload_json !== 'string' ||
          ids.has(row.id)
        )
          return;
        const record = parseRecord(kind, JSON.parse(row.payload_json));
        if (
          record.id !== row.id ||
          !sameTime(record.effectiveAt, row.effective_at) ||
          !sameTime(record.recordedAt, row.recorded_at) ||
          !sameTime(record.ingestedAt, row.ingested_at)
        )
          return;
        ids.add(row.id);
        members.push({
          kind,
          id: record.id,
          revision: fingerprint(record),
          projection: [
            record.effectiveAt ?? null,
            record.recordedAt ?? null,
            record.ingestedAt,
            stableJson(record),
            row.payload_json,
          ],
        });
      }
      if (
        expectedIds &&
        (ids.size !== expectedIds.size ||
          [...ids].some(id => !expectedIds.has(id)))
      )
        return;
      if (!this.signal.aborted) this.add({ key, complete: true, members });
    } catch {
      // The existing report remains governed by its strict generation fence.
      // An optional private member witness may not turn a read error into empty.
    }
  }
}
