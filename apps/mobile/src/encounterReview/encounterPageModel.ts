import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { composeEncounterModel } from '../agent/encounter/modelComposition';
import { extractEncounterCandidates } from '../agent/encounter/extraction';
import type { extractLocalTranscriptPages } from './extractLocalTranscriptPages';

/** A later request of the same page that adds only tool calls and their
 * results to the page request. Anything else would be a replay. */
function continuesWithToolResults(
  first: LanguageModelRequest,
  next: LanguageModelRequest,
) {
  const added = next.messages.slice(first.messages.length);
  return (
    added.length > 0 &&
    added.length % 2 === 0 &&
    JSON.stringify(next.messages.slice(0, first.messages.length)) ===
      JSON.stringify(first.messages) &&
    added.every((message, position) =>
      position % 2 === 0
        ? message.role === 'assistant' && Boolean(message.toolCalls?.length)
        : message.role === 'tool',
    )
  );
}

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
    let started = false;
    let first: LanguageModelRequest | undefined;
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
        // a replay of the page is refused.
        const continuation = Boolean(
          first && !input.bindPage && continuesWithToolResults(first, args[0]),
        );
        if (
          !(await isCurrent()) ||
          signal.aborted ||
          (started && !continuation) ||
          !input.selectionCurrent() ||
          (!started && input.bindPage && !input.bindPage(args[0], index))
        )
          throw new Error('The selected transcript page is unavailable.');
        if (!started) first = args[0];
        started = true;
        return model.provider.generate(...args);
      },
    };
    return extractEncounterCandidates({
      transcript,
      // A bound local page is a closed native route: it accepts one stock
      // page request and no tool exchange.
      model: {
        ...model,
        provider,
        ...(input.bindPage ? { closedNativePage: true as const } : {}),
      },
      isCurrent,
      signal,
    });
  };
}
