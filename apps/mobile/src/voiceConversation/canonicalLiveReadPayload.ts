import type { EvidenceBatch } from '@orot/agent-runtime';
import { utf8ByteLength } from '../aiFeatures/integration/evidenceUtils';
import { searchGatedLiveConversationTools } from './liveConversationToolPolicy';
import { liveReadResultItemLimit } from './liveConversationReadCatalog';

const readSourceKinds = new Set<string>([
  'personal_record',
  'reviewed_memory',
  'generated_artifact',
]);

/** The common-tools-v4 transfer body for one of the eight read tools. Only the
 * disclosed text of each item crosses it; no source row, native identity or
 * unrelated registry item does. Items that do not fit the 8192-byte native
 * limit are left out in order, and `complete` then says the answer is partial. */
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
  for (
    let count = Math.min(items.length, liveReadResultItemLimit);
    count >= (items.length ? 1 : 0);
    count -= 1
  ) {
    const payload = {
      tool,
      items: items.slice(0, count),
      complete: !partial && count === items.length,
    };
    const serialized = JSON.stringify(payload);
    if (utf8ByteLength(serialized) <= 8192) return { payload, serialized };
  }
  return undefined;
}
