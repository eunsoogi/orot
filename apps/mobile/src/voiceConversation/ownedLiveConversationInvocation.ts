import type {
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type {
  CurrentConversationRead,
  OwnedConversationReadTool,
} from '../conversationTools/ownedConversationReadSelection';
import { bindFeatureEvidenceRevalidation } from '../aiFeatures/integration/featureServiceExecution';
import type { RecordingChoiceTurn } from '../conversationTools/savedRecordingTranscriptTool';
import { createConversationToolBundle } from '../conversationTools/conversationToolBundle';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { createResearchInputTracker } from '../aiFeatures/integration/researchInputTracker';
import { offerConversationTools } from '../conversationTools/conversationToolOffer';
import { voiceCallToolRequest } from './liveConversationToolPolicy';
import type { prepareLiveConversationSearch } from './liveConversationSearch';
import type { RagConversationObserver } from '../ragConversation/conversationObserver';
import { artifactViewCoverage } from '../conversationTools/artifactViewBuilder';
import { LOCAL_SEARCH_FAILURE_GAP } from '../aiFeatures/integration/observeLocalSearchFailures';

const isAbort = (error: unknown) =>
  error instanceof Error && error.name === 'AbortError';

/** Bind the stock text Conversation read catalog to an already-owned Live graph.
 * 'local_read_only' is a runtime class, not proof of admission: a catalog tool
 * can still update its local index or need separate selected-source authority.
 * The host must positively permit each exact tool for the current verified
 * registration. Neither this adapter nor its result observer grants transfer.
 * A local read that fails here answers `unavailable`, so that the voice model
 * does not take silence for a missing record. Text Conversation keeps the error. */
export function bindOwnedLiveConversationInvocation(input: {
  readonly data: AiFeatureLocalData;
  readonly search?: Awaited<ReturnType<typeof prepareLiveConversationSearch>>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly registration?: readonly { readonly name: string }[];
  readonly observer?: RagConversationObserver;
  readonly recordingChoice?: RecordingChoiceTurn;
  readonly current: () => boolean;
  readonly permits: (tool: OwnedConversationReadTool) => boolean;
  readonly beforeRead: (
    signal: AbortSignal,
    request: EvidenceSearchRequest,
    tool: OwnedConversationReadTool,
  ) => Promise<boolean | CurrentConversationRead>;
  readonly startStockRead?: () => () => void;
  readonly didRead?: (id: string, result: EvidenceBatch) => void;
}) {
  if (input.current() !== true) return;
  const { data, registry, observer } = input;
  const { tools, readFacts } = createConversationToolBundle({
    data,
    registry,
    observer,
    researchInputs: createResearchInputTracker(
      registry,
      data,
      observer?.conversationScope,
    ),
    recordingChoice: input.recordingChoice,
    // The Live search snapshot is supplied separately from text preflight.
    publicSearchSucceeded: false,
  });
  // The shared builder decides what this voice call is offered; the search
  // snapshot supplies the recipients whose consent was on at call start.
  const registered = voiceCallToolRequest(
    input.search?.tools.map(tool => tool.id) ?? [],
    input.registration,
    readFacts.readTargets,
    readFacts.savedRecordings,
  );
  // Every save is admitted as its own turn, never here.
  const call = {
    ...registered,
    contains: [
      ...readFacts.readTargets,
      ...registered.contains.filter(fact => fact === 'recording-in-request'),
    ],
  };
  const offer = offerConversationTools(call);
  const candidates = offer.select([...tools, ...(input.search?.tools ?? [])]);
  if (new Set(candidates.map(tool => tool.id)).size !== candidates.length)
    return;

  const external = new Set<EvidenceSearchTool>(input.search?.tools ?? []);

  const readConsent: string[] = [];
  const bindings = candidates.map(tool => {
    const { id, sourceKind, inputSchema } = tool;
    const definition = {
      id,
      sourceKind,
      inputSchema,
      parseInput: (value: unknown) => tool.parseInput(value),
    };
    const current = () =>
      input.current() === true && input.permits(definition) === true;
    // Registration caps the grant. The current host must also permit the
    // exact schema and execution class. Re-prove ownership on every read.
    if (
      current() &&
      (external.has(tool) ||
        (tool.execution === 'local_read_only' &&
          !tool.additionalModelCalls &&
          !tool.prepareAuthorizedSearch))
    )
      readConsent.push(id);

    return {
      ...tool,
      // The graph uses the stock schema/binder and its ordinary authorization
      // first. This second owner/source fence covers the last awaited handoff.
      async search(...args: Parameters<EvidenceSearchTool['search']>) {
        const request = args[0];
        const { signal } = request;
        const owns = () => !signal.aborted && current();
        if (!owns()) return { status: 'consent_required' as const };
        const proof = await input.beforeRead(signal, request, definition);
        const mayRead = () =>
          owns() && (proof === true || (proof !== false && proof.current()));
        if (!mayRead()) return { status: 'consent_required' as const };
        // Isolate the stock search (including evidence construction) from
        // the earlier owner/protection proof. Report only a current read.
        const stockRead = input.startStockRead?.();
        let failed = false;
        const result = await tool.search(...args).catch((error: unknown) => {
          // A cancelled, locked or public read still sends nothing.
          if (external.has(tool) || !mayRead() || isAbort(error)) throw error;
          failed = true;
          return artifactViewCoverage(
            [],
            sourceKind,
            request.resultLimit,
            LOCAL_SEARCH_FAILURE_GAP,
          );
        });
        if (!mayRead()) return { status: 'consent_required' as const };
        if (!('status' in result)) {
          if (!failed) stockRead?.();
          input.didRead?.(id, result);
        }
        return mayRead() ? result : { status: 'consent_required' as const };
      },
    };
  });
  const toolOffer = offerConversationTools({ ...call, readConsent });
  const selected = toolOffer.select(bindings);
  if (selected.length && input.current() === true)
    return {
      toolOffer,
      tools: selected,
      revalidateEvidence: bindFeatureEvidenceRevalidation({
        registry,
        external: input.search,
      }),
    };
}
