import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { composeEncounterModel } from '../agent/encounter/modelComposition';
import { extractEncounterCandidates } from '../agent/encounter/extraction';
import type { extractLocalTranscriptPages } from './extractLocalTranscriptPages';

import { pageToolExchange } from './pageToolExchange';
/** Existing exact model execution, with one non-replayable invocation per
 * page and only that page's tool continuations after it. */
export function encounterPageModel(input: {
  readonly sourceId: string;
  readonly executionId: string;
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly consent: ExecutionConsentPort;
  readonly selectionCurrent: () => boolean;
  readonly bindPage?: (request: LanguageModelRequest, index: number) => boolean;
}): Parameters<typeof extractLocalTranscriptPages>[0]['extract'] {
  return (transcript, index, isCurrent, signal) => {
    const model = composeEncounterModel(
      input.sourceId,
      input.executionId + ':page:' + index,
      input.selected,
      input.consent,
    );
    const exchange = pageToolExchange();
    const provider = {
      id: model.provider.id,
      kind: model.provider.kind,
      displayName: model.provider.displayName,
      capabilities: {
        ...model.provider.capabilities,
        streaming: false,
      },
      async generate(...args: Parameters<typeof model.provider.generate>) {
        // The asynchronous source check can resolve before a queued Settings
        // change. Recheck the original selection in the dispatch turn.
        // After the page request, only its own tool continuation may follow;
        // a replay of the page is refused. The runtime alone may repeat the
        // request of a cut reply once.
        if (!(await isCurrent()) || signal.aborted || !input.selectionCurrent())
          throw new Error('The selected transcript page is unavailable.');
        const wire = exchange.project(args[0], args[1]?.repeated);
        if (!wire || (input.bindPage && !input.bindPage(wire, index)))
          throw new Error('The selected transcript page is unavailable.');
        const response = await model.provider.generate(wire, args[1]);
        if (response.ok) exchange.received(response.value);
        return response;
      },
    };
    return extractEncounterCandidates({
      transcript,
      model: { ...model, provider },
      isCurrent,
      signal,
    });
  };
}
