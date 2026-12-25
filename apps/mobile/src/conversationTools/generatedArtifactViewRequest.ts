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
    // The source binds to the turn: saving the answer reads it again after the
    // model run has ended and aborted the signal of the request.
    const ownerCurrent = () =>
      input.current() && request.operationRunId === input.operationRunId;
    return {
      ownerCurrent,
      current: () => ownerCurrent() && !request.signal.aborted,
      batch: generatedArtifactViewBatch(request, emptyGap),
    };
  };
}
