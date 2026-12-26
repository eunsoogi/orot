import type { EvidenceBatch } from '@orot/agent-runtime';
import { healthContextSizeGaps } from '../conversationTools/healthContextSizeGaps';
import { healthContextToolDefinition } from '../conversationTools/healthContextToolDefinition';
import { utf8ByteLength } from '../aiFeatures/integration/evidenceUtils';
import { LOCAL_SEARCH_FAILURE_GAP } from '../aiFeatures/integration/observeLocalSearchFailures';
import { isLiveHealthGap } from './liveStockHealthDescriptor';
import { shortenedHealthTopic } from './shortenedHealthTopic';
import { liveResultLimit } from './stockLiveToolCatalog';

type Item = Pick<
  EvidenceBatch['items'][number],
  'evidenceId' | 'evidenceRevision' | 'content'
>;

/** The transfer body of a health read. No complete source row, native identity,
 * transcript or unrelated registry item crosses this projection. It always says
 * what the model can answer from: `complete`, the `gaps` that Conversation gives
 * a model, as code names only, and `unavailable` for a read that failed. Whole
 * topics that do not fit are left out. A single topic loses its last parts. */
export function canonicalLiveHealthPayload(batch: EvidenceBatch) {
  if (batch.items.some(item => item.sourceKind !== 'personal_record')) return;
  const { coverage } = batch;
  const partial = coverage.some(row => row.truncated || row.gaps.length > 0);
  const named = coverage.flatMap(row => row.gaps).filter(isLiveHealthGap);
  const unavailable =
    !batch.items.length &&
    coverage.some(
      row => row.unavailable || row.gaps.includes(LOCAL_SEARCH_FAILURE_GAP),
    );
  const body = (items: readonly Item[], sizeGap?: string) => {
    const payload = {
      tool: healthContextToolDefinition('rag').id,
      items,
      complete: !partial && !unavailable && !sizeGap,
      gaps: [...new Set([...named, ...(sizeGap ? [sizeGap] : [])])],
      ...(unavailable ? { unavailable: true as const } : {}),
    };
    return { payload, serialized: JSON.stringify(payload) };
  };
  const fits = ({ serialized }: ReturnType<typeof body>) =>
    utf8ByteLength(serialized) <= liveResultLimit;

  const items = batch.items.map(
    ({ evidenceId, evidenceRevision, content }): Item => ({
      evidenceId,
      evidenceRevision,
      content,
    }),
  );
  const whole = body(items);
  if (fits(whole)) return whole;
  const { topics, withinTopic } = healthContextSizeGaps;
  if (items.length === 1) {
    const cut = (content: string) =>
      body([{ ...items[0]!, content }], withinTopic);
    const content = shortenedHealthTopic(items[0]!.content, text =>
      fits(cut(text)),
    );
    if (content !== undefined) return cut(content);
  }
  const kept: Item[] = [];
  for (const item of items)
    if (fits(body([...kept, item], topics))) kept.push(item);
  return body(kept, topics);
}
