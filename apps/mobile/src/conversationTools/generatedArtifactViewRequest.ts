import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { artifactViewCoverage } from './artifactViewBuilder';

type ViewRequest = Parameters<EvidenceSearchTool['search']>[0];

/** Binds presentation only; resultLimit is read when the batch is produced. */
function generatedArtifactViewBatch(request: ViewRequest, emptyGap: string) {
  return (items: EvidenceBatch['items']): EvidenceBatch =>
    artifactViewCoverage(
      items,
      'generated_artifact',
      request.resultLimit,
      emptyGap,
    );
}

/** Identifies an explicit view without performing admission or touching a reader. */
export function bindGeneratedArtifactViewRequest(
  view: string,
  input: { readonly operationRunId: string; current(): boolean },
  emptyGap: string,
) {
  return (request: ViewRequest) => {
    if (request.input.view !== view) return undefined;
    return {
      current: () =>
        !request.signal.aborted &&
        input.current() &&
        request.operationRunId === input.operationRunId,
      batch: generatedArtifactViewBatch(request, emptyGap),
    };
  };
}
