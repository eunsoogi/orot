import type { SqlExecutor } from '@orot/storage';
import type { HistoricalDialogueParent } from '../ragConversation/conversationRetention';

/** Copied dialogue is not evidence. Keep only its already-committed owner
 * identity so edits and removals still invalidate the derived turn. */
export function validHistoricalDialogueParents(
  value: unknown,
  artifactId: unknown,
): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || !value.length) return false;
  const seen = new Set<string>();
  for (const parent of value) {
    if (
      !parent ||
      typeof parent !== 'object' ||
      Object.keys(parent).length !== 2 ||
      typeof parent.id !== 'string' ||
      !parent.id ||
      parent.id.length > 200 ||
      parent.id === artifactId ||
      seen.has(parent.id) ||
      typeof parent.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(parent.createdAt)) ||
      new Date(parent.createdAt).toISOString() !== parent.createdAt
    )
      return false;
    seen.add(parent.id);
  }
  return true;
}

/** An answer names only dialogue of its own conversation. A turn that was
 * removed meanwhile has no owner left and does not refuse the answer. */
export async function assertDialogueOfSession(
  tx: SqlExecutor,
  sessionId: string,
  parents: readonly HistoricalDialogueParent[] = [],
) {
  if (!parents.length) return;
  const { rows } = await tx.execute(
    `SELECT 1 FROM conversation_artifacts WHERE session_id IS NOT ?
      AND id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [sessionId, JSON.stringify(parents.map(({ id }) => id))],
  );
  if (rows.length)
    throw new Error('The dialogue belongs to another conversation.');
}
