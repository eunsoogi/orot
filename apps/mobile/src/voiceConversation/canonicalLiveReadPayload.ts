import type { EvidenceBatch } from '@orot/agent-runtime';
import { utf8ByteLength } from '../aiFeatures/integration/evidenceUtils';
import { LOCAL_SEARCH_FAILURE_GAP } from '../aiFeatures/integration/observeLocalSearchFailures';
import { searchGatedLiveConversationTools } from './liveConversationToolPolicy';
import { liveReadResultItemLimit } from './liveConversationReadCatalog';
import { liveResultLimit } from './stockLiveToolCatalog';

const readSourceKinds = new Set<string>([
  'personal_record',
  'reviewed_memory',
  'generated_artifact',
]);

/** The common-tools-v4 transfer body for one of the read tools. Only the
 * disclosed text of each item crosses it; no source row, native identity or
 * unrelated registry item does. Items that do not fit the limit of one
 * result are left out in order, and `complete` then says the answer is partial.
 * A read that could not open its source, or a ranked search that could not run,
 * says `unavailable`, so the voice model does not report that nothing exists. */
export function canonicalLiveReadPayload(tool: string, batch: EvidenceBatch) {
  const search = searchGatedLiveConversationTools.some(id => id === tool);
  if (
    batch.items.some(item =>
      search
        ? item.sourceKind !== 'external_medical'
        : !readSourceKinds.has(item.sourceKind),
    )
  )
    return;
  const items = batch.items.map(
    ({ evidenceId, evidenceRevision, content }) => ({
      evidenceId,
      evidenceRevision,
      content,
    }),
  );
  const partial = batch.coverage.some(
    coverage => coverage.truncated || coverage.gaps.length > 0,
  );
  const unavailable =
    !items.length &&
    batch.coverage.some(
      coverage =>
        coverage.unavailable ||
        coverage.gaps.includes(LOCAL_SEARCH_FAILURE_GAP),
    );
  for (
    let count = Math.min(items.length, liveReadResultItemLimit);
    count >= 0;
    count -= 1
  ) {
    const payload = {
      tool,
      items: items.slice(0, count),
      complete: !partial && count === items.length,
      ...(unavailable ? { unavailable: true as const } : {}),
    };
    const serialized = JSON.stringify(payload);
    if (utf8ByteLength(serialized) <= liveResultLimit)
      return { payload, serialized };
  }
  return undefined;
}
