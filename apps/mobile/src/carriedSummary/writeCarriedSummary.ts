import { callModel, type ExecutionConsentPort } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import {
  resolveSelectedAiProvider,
  type SelectedAiResolution,
} from '../aiFeatures/integration/provider';
import {
  publishCarriedSummary,
  readCarriedSummary,
  type PendingCarriedReport,
} from '../storage/carriedSummaryStore';
import { carriedSummaryMaterial } from './summaryMaterial';
import {
  carriedSummaryExecution,
  carriedSummaryRequest,
  readCarriedSummaryAnswer,
} from './summaryRequest';
import { carriedSummarySizes } from './summarySize';

export type CarriedSummaryPorts = Readonly<{
  /** Reads saved permissions only. It never opens a question. */
  consent: ExecutionConsentPort;
  resolveSelected?: () => Promise<SelectedAiResolution>;
}>;

/** Write the carried summary again with one request.
 *
 * `maySend` is asked once the material is read and the permission is checked,
 * right before the request goes to the model. After a yes it must stay yes:
 * it is asked again during the call, and a no would drop the answer.
 *
 * Whatever goes wrong, nothing is stored: the summary before it stays, and the
 * waiting reports go into the summary of the next report. No outcome is logged. */
export async function writeCarriedSummary(
  database: SqlDatabase,
  pending: readonly PendingCarriedReport[],
  { consent, resolveSelected }: CarriedSummaryPorts,
  maySend: () => boolean,
  signal: AbortSignal,
): Promise<boolean> {
  const selected = await (resolveSelected?.() ??
    resolveSelectedAiProvider(undefined, undefined, 'conversation-text'));
  if (selected.status !== 'ready') return false;
  const { provider } = selected;
  const sizes = carriedSummarySizes(selected.option);
  const previous = await readCarriedSummary(database);
  const read = await carriedSummaryMaterial(
    database,
    previous,
    pending,
    sizes,
    provider,
    signal,
  );
  if (!read || signal.aborted) return false;
  const outcome = await callModel(
    provider,
    carriedSummaryRequest(read.material, sizes, provider),
    carriedSummaryExecution(
      selected,
      `carried-summary-${pending[0]!.kind}-${pending[0]!.id}`,
    ),
    consent,
    signal,
    undefined,
    undefined,
    undefined,
    maySend,
  );
  if (outcome.status !== 'response' || signal.aborted) return false;
  const claims = readCarriedSummaryAnswer(
    outcome.response,
    sizes.summaryTokens,
  );
  if (!claims) return false;
  return publishCarriedSummary(database, {
    ...(previous ? { previousToken: previous.token } : {}),
    claims,
    ...(read.cutoff ? { cutoff: read.cutoff } : {}),
    sources: read.sources,
    settled: read.settled,
    createdAt: new Date().toISOString(),
  });
}
