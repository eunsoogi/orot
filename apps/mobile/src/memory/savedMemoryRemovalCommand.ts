import { isExactDeletableAgentMemory } from '../storage/agentMemoryExactDeletion';
import { savedBookmarkRemovalAdapter } from './savedBookmarkRemovalTarget';
import { savedAgentMemoryDeletion } from './savedAgentMemoryDeletion';
import type { SavedBookmarkRemoval } from './savedBookmarkRemoval';
import {
  isConversationAnswerMemory,
  isGeneratedReportMemory,
  isHistoryMemory,
  type SavedMemory,
} from './unifiedSavedMemories';

type Guard = Parameters<SavedBookmarkRemoval>[0];
type StockAdapter = (guard: Guard) => Promise<boolean>;
/** Every displayed row receives the same command target shape. Only the
 * corresponding exact read can supply a private mutation adapter. */
export type SavedMemoryRemovalTarget = Readonly<{
  row: SavedMemory;
  capability: 'admitted' | 'unavailable';
}>;

const admittedTargets = new WeakMap<SavedMemoryRemovalTarget, StockAdapter>();

export function supportsPhysicalSavedMemoryDeletion(row: SavedMemory) {
  if (isHistoryMemory(row)) return true;
  if (isConversationAnswerMemory(row) || isGeneratedReportMemory(row))
    return false;
  return (
    !row.unavailableReason &&
    Boolean(savedAgentMemoryDeletion(row)) &&
    isExactDeletableAgentMemory(row)
  );
}

export function savedMemoryRemovalTarget(
  row: SavedMemory,
  requirePhysical = false,
): SavedMemoryRemovalTarget {
  let execute: StockAdapter | undefined;
  if (isHistoryMemory(row)) {
    execute = async guard => {
      const { openLocalCurrentHistoryDeletion } =
        require('../manualHistory/localRepository') as typeof import('../manualHistory/localRepository');
      const repository = await openLocalCurrentHistoryDeletion();
      return (
        (await guard.confirm()) &&
        guard.current() &&
        repository.deleteCurrent(row.record.id, guard.current)
      );
    };
  } else if (isConversationAnswerMemory(row) || isGeneratedReportMemory(row)) {
    if (!requirePhysical) execute = savedBookmarkRemovalAdapter(row);
  } else {
    const removeAgent = savedAgentMemoryDeletion(row);
    if (
      removeAgent &&
      (!requirePhysical || supportsPhysicalSavedMemoryDeletion(row))
    )
      execute = guard => removeAgent(guard.current, requirePhysical);
  }
  const target: SavedMemoryRemovalTarget = {
    row,
    capability: execute ? 'admitted' : 'unavailable',
  };
  if (execute) admittedTargets.set(target, execute);
  return target;
}

/** The UI has one command and never dispatches a type-specific mutation. */
export async function removeSavedMemory(
  target: SavedMemoryRemovalTarget,
  guard: Guard,
) {
  if (!guard.current() || !(await guard.confirm()) || !guard.current())
    return 'retired';
  const execute = admittedTargets.get(target);
  if (!execute) return 'unavailable';
  admittedTargets.delete(target);
  const removed = await execute(guard);
  return !guard.current() ? 'retired' : removed ? 'removed' : 'stale';
}
