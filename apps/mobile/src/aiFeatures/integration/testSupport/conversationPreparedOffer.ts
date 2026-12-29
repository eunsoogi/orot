import { idsOfSharedTools } from '../../../conversationTools/testSupport/sharedDescriptions';
import { withNativeTools } from '../../../../../../packages/agent-runtime/src/multiAgent/nativeTools';
import {
  buildTaskRequest,
  responderResearchAvailability,
} from '../../../../../../packages/agent-runtime/src/multiAgent/requests';
import { initialState } from '../../../../../../packages/agent-runtime/src/multiAgent/workflowSupport';
import { bindCurrentConversationTask } from '../../../ragConversation/currentConversationTask';
import { guidedReadOptions } from '../../../ragConversation/guidedLookupTask';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { conversationExternalEvidence } from '../../../conversationTools/conversationExternalEvidence';
import { photo as boundPhoto } from '../conversationBackgroundProvider';
import { conversationMutationExecution } from '../conversationMutationExecution';
import { prepareConversationPhoto } from '../conversationPhotoService';
import { conversationRunWorkflow } from '../conversationRunOptions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createResearchInputTracker } from '../researchInputTracker';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';
import {
  noIO,
  onDevice,
  prior,
  remote,
  textData,
  type textRequests,
  yes,
} from './conversationToolOfferRequests';

type Input = Parameters<typeof conversationMutationExecution>[0];
export type TextOfferInput = (typeof textRequests)[string] &
  Pick<Input, 'standingAuthoredNote' | 'remoteMemory'> & {
    withoutToolCalling?: boolean;
    syntheticProviderId?: string;
    /** The entry the request came through. Conversation when absent. */
    entryIntent?: 'possibilities';
    readers?: Partial<
      Pick<
        ReturnType<typeof textData>,
        | 'readHealthContext'
        | 'summaryArtifactDiscovery'
        | 'conversationArtifactDiscovery'
        | 'researchArtifactDiscovery'
      >
    >;
  };

/** Inspect the workflow handed to the first turn, after photo and history
 * binding. No provider, search or save is executed by this probe. */
export async function prepareTextOffer(request: TextOfferInput) {
  const data = {
    ...textData(),
    ...request.readers,
    confirmAuthoredMemoryTerminal: noIO,
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const base = request.remote ? remote() : onDevice;
  const id = request.syntheticProviderId;
  const target = id
    ? {
        ...base,
        provider: { ...base.provider, id },
        selection: { ...base.selection, providerId: id },
      }
    : base;
  const provider = target.provider;
  const selected = (
    request.withoutToolCalling
      ? {
          ...target,
          provider: {
            ...provider,
            capabilities: { ...provider.capabilities, toolCalling: false },
          },
        }
      : target
  ) as Input['selected'];
  const question = request.question ?? '오늘 걸음 수 알려 줘.';
  const { observer } = request;
  const photo = boundPhoto(observer);
  const photoEvidence = photo
    ? await prepareConversationPhoto({
        photo,
        question,
        selected,
        registry,
        sessionId: observer.retentionSession?.id,
        signal: new AbortController().signal,
        data: {
          ...data,
          validateConversationPhotoInput: async submitted =>
            submitted === photo.submitted,
        },
      })
    : undefined;
  const researchInputs = createResearchInputTracker(
    registry,
    data,
    'synthetic',
  );
  const { consent } = publicEvidenceFixture();
  const external = request.search
    ? conversationExternalEvidence({
        selected: remote(),
        consent,
        observer,
        queryConsent: { authorize: noIO },
        externalEvidence: { search: noIO },
        loadLocalData: noIO,
        researchInputs,
      } as never).tools
    : [];
  const bundle = createConversationToolBundle({
    data,
    registry,
    observer,
    researchInputs,
    selected,
    externalTools: external,
    publicSearchSucceeded: true,
    literatureOnly: request.literatureOnly,
  });
  const baseExecution = bundle.prepareExecution({
    selected,
    operationRunId: 'synthetic-run',
    consent,
  });
  const mutation = conversationMutationExecution({
    baseExecution,
    photo,
    photoEvidence,
    selected,
    data,
    registry,
    observer,
    question,
    readFacts: bundle.readFacts,
    remoteMemory: request.remoteMemory,
    standingAuthoredNote: request.standingAuthoredNote,
    history: {
      priorTurns: [],
      references: [],
      historicalDialogueParents: request.priorAnswer ? [{ id: 'answer' }] : [],
      protectedAuthoredSources: request.priorStatement
        ? [{ id: 'prior', createdAt: '2026-01-01T00:00:00Z', question: prior }]
        : [],
    } as never,
    ...(request.visitAdmission
      ? {
          visitQuestionsLinkAdmission: {
            scope: 'visit-questions-link',
            isCurrent: yes,
          } as never,
        }
      : {}),
  });
  try {
    const prepared = conversationRunWorkflow(
      mutation.execution,
      async () => true,
      Boolean(request.priorAnswer),
      {
        eager: { status: 'consent_required' },
        chargeEagerSearch: false,
      },
    );
    const actions = 'actions' in prepared ? (prepared.actions ?? []) : [];
    const declared = prepared.declaredResultTools ?? [];
    const initialEvidence = {
      items: photoEvidence ?? [],
      coverage: [],
      conflicts: [],
    };
    const task = bindCurrentConversationTask(
      {
        workflow: prepared,
        question,
        entryIntent: request.entryIntent ?? 'conversation',
        authoredCurrentRequest: observer.inputOrigin === 'composer',
        photoEvidence,
        previousMessages: [],
        rag: { search: noIO },
        loadCurrentEvidence: noIO,
      },
      initialEvidence,
    );
    const options = {
      ...prepared,
      ...guidedReadOptions(task, prepared),
      task,
      request: question,
      context: { previousConversation: [] },
      initialEvidence,
    };
    // Use the production serializer before any tool runs. A provider without
    // native calls receives no native declarations, even with a guided catalog.
    const state = initialState(options);
    const built = await buildTaskRequest(
      options.provider,
      task,
      {
        request: question,
        context: options.context,
        evidence: options.initialEvidence,
        research: responderResearchAvailability(
          options.execution,
          options.tools,
          state,
          false,
          options.provider.capabilities.toolCalling,
        ),
      },
      state.budget,
    );
    if (built.status !== 'ready') throw new Error('No first request was built');
    const first = withNativeTools(
      {
        options,
        signal: new AbortController().signal,
        timedOut: () => false,
        currentEvidence: options.initialEvidence,
      },
      state,
      built.request,
    );
    return {
      firstRequest: first,
      nativeHealthSchema: first.tools?.find(
        tool => tool.name === conversationToolIds.health,
      )?.inputSchema,
      nativeIds: idsOfSharedTools(first.tools ?? []),
      ids: idsOfSharedTools([...options.tools, ...actions, ...declared]),
      /** What the request has something to act on, reads first. */
      bound: [...options.tools, ...actions].map(tool => tool.id),
      /** What every other listed tool answers without running anything. */
      results: Object.fromEntries(
        declared.map(({ id: tool, result }) => [tool, result]),
      ),
      actions: actions.map(tool => tool.id),
      offer: mutation.toolOffer,
      photoBound: 'photoInput' in prepared,
      selected: { providerId: selected.provider.id, modelId: selected.modelId },
    };
  } finally {
    mutation.disposeAnswerMemory();
  }
}
