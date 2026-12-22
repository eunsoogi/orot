import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { toolCallingModel } from '../../../conversationTools/testSupport/toolCallingModel';
import { ragConversationTask } from '../../../ragConversation/task';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { conversationExternalEvidence } from '../../../conversationTools/conversationExternalEvidence';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { conversationHistoryAction } from '../conversationHistoryAction';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import { localData } from './featureServiceFixtures';
import { createResearchInputTracker } from '../researchInputTracker';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';

export const toolName = {
  health: 'local-health-context',
  summary: 'local-generated-artifacts',
  selector: 'local-saved-recording-transcript',
};
export const owner = {
  callId: 'synthetic-call',
  sessionId: 'synthetic-session',
  delegationId: 'synthetic-delegation',
  responseId: 'synthetic-response',
};
export function fixture(selector: boolean) {
  const { selected, consent, search } = publicEvidenceFixture();
  const noIO = jest.fn(async (): Promise<never> => {
    throw new Error(
      'Descriptor selection must not read, write or use a provider',
    );
  });
  const provider = {
    ...selected.provider,
    capabilities: { ...selected.provider.capabilities, toolCalling: true },
    generate: noIO,
  };
  const data = {
    ...localData([]).data,
    readHealthContext: noIO,
    summaryArtifactDiscovery: noIO,
    findSavedRecordings: selector ? noIO : undefined,
    saveConversationHistory: noIO,
  };
  const observer: RagConversationObserver = {
    inputOrigin: 'composer',
    protectedLocalInput: true,
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const researchInputs = createResearchInputTracker(
    registry,
    data,
    'synthetic',
  );
  const external = conversationExternalEvidence({
    selected,
    consent,
    observer,
    queryConsent: { authorize: noIO },
    externalEvidence: { search: noIO },
    loadLocalData: noIO,
    researchInputs,
  });
  const text = createConversationToolBundle({
    selected: toolCallingModel,
    data,
    registry,
    observer,
    researchInputs,
    externalTools: external.tools,
    publicSearchSucceeded: true,
  }).tools;
  const beforeRead = jest.fn(async () => true);
  const actions = conversationHistoryAction({
    data,
    registry,
    observer,
    question: 'Synthetic request',
    admittedQuestions: [],
  });
  const workflow = (tools: readonly EvidenceSearchTool[]) => ({
    ...executionOptions({
      registry,
      selected: { ...selected, provider },
      operationRunId: 'synthetic-run',
      consent,
      tools,
      consentPurpose: 'record_conversation',
    }),
    request: 'Synthetic request',
    context: { previousConversation: [] },
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    task: ragConversationTask,
    actions,
  });
  return { data, registry, observer, text, workflow, noIO, beforeRead, search };
}
