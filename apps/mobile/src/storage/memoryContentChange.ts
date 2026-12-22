/** Compare parsed metadata paths so key order does not change the source revision. */
export function jsonValueChangedPredicate(
  oldValue: string,
  newValue: string,
  path = '$',
): string {
  const oldTree = `SELECT fullkey, type, atom FROM json_tree(${oldValue}, '${path}')`;
  const newTree = `SELECT fullkey, type, atom FROM json_tree(${newValue}, '${path}')`;
  return `(EXISTS (${oldTree} EXCEPT ${newTree}) OR EXISTS (${newTree} EXCEPT ${oldTree}))`;
}

/** Erasing a memory that the person deleted (eraseRetiredAgentMemory) leaves an
 * empty text. A saved memory never has one otherwise. */
const memoryNotErased = "json_extract(NEW.record_json, '$.text') IS NOT ''";

/** Whether an update changed what a memory says. Erasing a deleted memory is not
 * such a change. It must not close, withdraw or remove a result that cites the
 * memory: its deletion marker already decides that. */
export function memoryContentChangedPredicate(): string {
  return `(${memoryNotErased} AND (
    json_extract(OLD.record_json, '$.text') IS NOT json_extract(NEW.record_json, '$.text')
    OR ${jsonValueChangedPredicate('OLD.record_json', 'NEW.record_json', '$.meta')}))`;
}

/** The guard of a per-table trigger that ends work in progress on any update of
 * its table. It skips the erasure alone: every other update still counts, also
 * one that changes neither the text nor the metadata of a memory. */
export const memoryErasureGuard = (table: string, event: string) =>
  table === 'agent_memory_records' && event === 'UPDATE'
    ? `WHEN ${memoryNotErased} `
    : '';
