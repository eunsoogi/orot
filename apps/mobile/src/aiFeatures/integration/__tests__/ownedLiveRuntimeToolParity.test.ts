import {
  runOwnedLiveGraphTool,
  createLiveToolManifest,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { withNativeTools } from '../../../../../../packages/agent-runtime/src/multiAgent/nativeTools';
import { initialState } from '../../../../../../packages/agent-runtime/src/multiAgent/workflowSupport';
import { conversationHistoryAction } from '../conversationHistoryAction';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { voiceCallToolRequest } from '../../../voiceConversation/liveConversationToolPolicy';
import {
  fixture,
  owner,
  toolName,
} from '../testSupport/ownedLiveRuntimeToolParityFixture';

test.each([
  {
    selector: true,
    summary: true,
    names: [toolName.health, toolName.summary, toolName.selector],
  },
  {
    selector: false,
    summary: true,
    names: [toolName.health, toolName.summary],
  },
  {
    selector: true,
    summary: false,
    names: [toolName.health, toolName.selector],
  },
])('text and Live expose the same permitted manifest: $names', async row => {
  const f = fixture(row.selector);
  const allowed = new Set([
    toolName.health,
    toolName.selector,
    ...(row.summary ? [toolName.summary] : []),
  ]);
  const permits = ({ id }: Pick<EvidenceSearchTool, 'id'>) => allowed.has(id);
  const signal = new AbortController().signal;
  const textWorkflow = f.workflow(f.text.filter(permits));
  const state = { ...initialState(textWorkflow), modelCalls: 1 };
  const textRequest = withNativeTools(
    {
      options: textWorkflow,
      signal,
      timedOut: () => false,
      currentEvidence: textWorkflow.initialEvidence,
    },
    state,
    { messages: [] },
  );
  const expected = textRequest.tools?.map(
    ({ name, description, inputSchema }) => ({
      name,
      description,
      parameters: inputSchema,
    }),
  );
  expect(expected?.map(tool => tool.name)).toEqual(row.names);
  expect(textWorkflow.actions).toEqual([]);
  const live = bindOwnedLiveConversationInvocation({
    data: f.data,
    registry: f.registry,
    observer: f.observer,
    current: () => true,
    permits,
    beforeRead: f.beforeRead,
  });
  expect(live).toBeDefined();
  expect(live!.toolOffer.offered).toEqual(live!.tools.map(tool => tool.id));
  if (!row.summary)
    expect(live!.toolOffer.excluded).toContainEqual({
      id: toolName.summary,
      precondition: 'read-consent',
      reason: 'consent-absent',
    });
  const select = jest.fn(
    async (
      _manifest: Parameters<
        Parameters<typeof runOwnedLiveGraphTool>[0]['select']
      >[0],
    ) => undefined,
  );
  await runOwnedLiveGraphTool({
    workflow: f.workflow(live!.tools),
    owner,
    signal,
    utterance: { kind: 'context-free', current: () => true },
    current: () => true,
    nativeChallengeCurrent: () => false,
    select,
  });
  expect(select).toHaveBeenCalledTimes(1);
  // Live gets the same declarations for every tool a voice call is offered.
  // The recording selector needs a request that asks about a recording, which
  // a voice call registered at call start never has, even if a host permits it.
  const call = offerConversationTools(voiceCallToolRequest());
  expect(select.mock.calls[0][0]).toEqual(
    expected?.filter(tool => call.offers(tool.name)),
  );
  expect(call.offers(toolName.selector)).toBe(false);
  expect(f.noIO).not.toHaveBeenCalled();
  expect(f.beforeRead).not.toHaveBeenCalled();
  expect(f.search).not.toHaveBeenCalled();
});

test('a context-free Live turn cannot inherit the write admitted by an owned text turn', async () => {
  const f = fixture(false);
  const actions = conversationHistoryAction({
    data: f.data,
    registry: f.registry,
    observer: {
      ...f.observer,
      retentionSession: { id: 'synthetic-owner', version: 1 },
      retentionRequestId: 'synthetic-request',
      confirmHistorySave: f.noIO,
    },
    question: 'Synthetic request',
    admittedQuestions: [],
  });
  expect(actions.map(action => action.id)).toEqual([
    'save-past-health-history',
  ]);
  const select = jest.fn(async () => undefined);
  await runOwnedLiveGraphTool({
    workflow: { ...f.workflow(f.text), actions },
    owner,
    signal: new AbortController().signal,
    utterance: { kind: 'context-free', current: () => true },
    current: () => true,
    nativeChallengeCurrent: () => false,
    select,
  });
  expect(select).not.toHaveBeenCalled();
  expect(f.noIO).not.toHaveBeenCalled();
});

test.each([false, true])(
  'the full prepared text manifest round trips without tool I/O (recording selector: %s)',
  selector => {
    const f = fixture(selector);
    const workflow = f.workflow(f.text);
    const options = {
      ...workflow,
      actions: conversationHistoryAction({
        data: f.data,
        registry: f.registry,
        observer: {
          ...f.observer,
          retentionSession: { id: 'synthetic-owner', version: 1 },
          retentionRequestId: 'synthetic-request',
          confirmHistorySave: f.noIO,
        },
        question: workflow.request,
        admittedQuestions: [],
      }),
    };
    const request = withNativeTools(
      {
        options,
        signal: new AbortController().signal,
        timedOut: () => false,
        currentEvidence: options.initialEvidence,
      },
      { ...initialState(options), modelCalls: 1 },
      { messages: [] },
    );
    const definitions = request.tools ?? [];
    expect(definitions.map(tool => tool.name)).toContain(
      'save-past-health-history',
    );
    expect(definitions.some(tool => tool.name === toolName.selector)).toBe(
      selector,
    );

    const manifest = createLiveToolManifest(definitions)!;
    expect(
      manifest.declarations.map(({ name, description, parameters }) => ({
        name: manifest.canonicalName(name),
        description,
        inputSchema: parameters,
      })),
    ).toEqual(definitions);
    expect(f.noIO).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
  },
);
