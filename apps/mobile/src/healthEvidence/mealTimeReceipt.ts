import type { EvidenceReference } from '@orot/agent-runtime';
import type { SqlExecutor } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';

const locatorKind = 'meal_record_time';

/** A cited meal and the time it had. Menu, photo and slot edits do not change
 * the revision, because a time comparison never used them. */
export type MealTimeReceipt = Readonly<{ id: string; revision: string }>;

export const mealTimeRevision = (id: string, occurredAt: string) =>
  fingerprint({ id, occurredAt });

export function mealTimeReference(
  id: string,
  occurredAt: string,
): EvidenceReference {
  const revision = mealTimeRevision(id, occurredAt);
  return {
    sourceKind: 'personal_record',
    sourceId: id,
    evidenceId: id,
    sourceRevision: revision,
    evidenceRevision: revision,
    reviewState: 'unknown',
    // The time stays in the meal record, so a deleted meal leaves none behind.
    effectiveTime: null,
    locator: { kind: locatorKind, version: 1 },
  };
}

/** Recognizes only references built by `mealTimeReference`. */
export function mealTimeReceipt(
  reference: EvidenceReference,
): MealTimeReceipt | undefined {
  const { locator, evidenceId: id, evidenceRevision: revision } = reference;
  return locator &&
    typeof locator === 'object' &&
    !Array.isArray(locator) &&
    (locator as Readonly<Record<string, unknown>>).kind === locatorKind &&
    revision
    ? { id, revision }
    : undefined;
}

/** Reads the recorded time alone; undefined once the meal is deleted. */
export async function readMealTimeRevision(executor: SqlExecutor, id: string) {
  const { rows } = await executor.execute(
    'SELECT effective_at FROM meal_entries WHERE id = ? AND deleted_at IS NULL',
    [id],
  );
  const at = rows[0]?.effective_at;
  return typeof at === 'string' ? mealTimeRevision(id, at) : undefined;
}
