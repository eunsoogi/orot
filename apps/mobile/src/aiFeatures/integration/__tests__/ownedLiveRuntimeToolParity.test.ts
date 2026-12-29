import {
  runOwnedLiveGraphTool,
  createLiveToolManifest,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { withNativeTools } from '../../../../../../packages/agent-runtime/src/multiAgent/nativeTools';
import { initialState } from '../../../../../../packages/agent-runtime/src/multiAgent/workflowSupport';
import { conversationHistoryAction } from '../conversationHistoryAction';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { conversationToolDeclarations } from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { voiceCallToolRequest } from '../../../voiceConversation/liveConversationToolPolicy';
import {
  fixture,
  owner,
  toolName,
} from '../testSupport/ownedLiveRuntimeToolParityFixture';

const reads = Object.values(conversationToolDeclarations)
  .filter(tool => tool.kind === 'read')
  .map(tool => tool.id as string);

test.each([
  { selector: true, granted: [toolName.health, toolName.summary] },
  { selector: false, granted: [toolName.health, toolName.summary] },
  { selector: true, granted: [toolName.health] },
  { selector: true, granted: [] },
])('text and Live expose the same manifest: %j', async row => {
  const f = fixture(row.selector);
  // The call's consent caps what a read returns, never which tools are listed.
  const permits = ({ id }: Pick<EvidenceSearchTool, 'id'>) =>
    row.granted.includes(id);
  const signal = new AbortController().signal;
  const call = offerConversationTools(voiceCallToolRequest());
  const textWorkflow = f.workflow(f.text.filter(tool => call.offers(tool.id)));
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
  // A read whose catalog this data does not open has no handler here.
  expect(expected?.map(tool => tool.name)).toEqual(
    reads.filter(
      id =>
        call.offers(id) &&
        id !== appDataReads.conversation &&
        id !== appDataReads.research &&
        (row.selector || id !== toolName.selector),
    ),
  );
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
  expect(live!.toolOffer.offered).toEqual(call.offered);
  expect(live!.toolOffer.excluded).toEqual(call.excluded);
  const summary = live!.tools.find(tool => tool.id === toolName.summary)!;
  if (!row.granted.includes(toolName.summary))
    await expect(
      summary.search({ signal } as Parameters<typeof summary.search>[0]),
    ).resolves.toEqual({ status: 'consent_required' });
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
  expect(select.mock.calls[0][0]).toEqual(expected);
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
