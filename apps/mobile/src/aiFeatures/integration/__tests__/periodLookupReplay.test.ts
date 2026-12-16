import { conversationToolDefinitionsForProvider } from '../../../../../../packages/agent-runtime/src/multiAgent/guidedSchema';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { healthContextToolDescription } from '../../../conversationTools/healthContextToolDefinition';
import { restoreConversationTask } from '../../../ragConversation/conversationTaskVersions';
import { continuationInput } from '../../../storage/conversationWorkflowContinuationIdentity';
import { conversationWorkflowEvidenceCache } from '../conversationWorkflowEvidenceCache';
import { fingerprint } from '../evidenceUtils';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';
import { coldRagFactoryFixture } from '../testSupport/coldRagFactoryFixture';
import { noIO } from '../testSupport/conversationToolOfferRequests';

// Captured from the task and actual retained declaration at d01f109752.
// A change to today's factory must not silently change both sides of the test.
const saved: Readonly<Record<string, string>> = {
  '75': 'da2a19434388ec8f',
  '76': 'fe15fc0e4accfd22',
  '84': 'ca2afe0aaecad266',
  '85': 'e58cd39dfef4d851',
  '86': 'f5460247ae8b5ab3',
  '87': 'f2d93024686a26c8',
  '88': 'e4f7d88c2b7495c0',
  '89': 'cba7b54fa5d3504b',
};

test.each([...Object.keys(saved), '86p1', '87p1', '88p1', '89p1'])(
  'restores the saved period contract v%s without a new model call or read',
  async taskVersion => {
    const f = await coldRagFactoryFixture(undefined, data => {
      Object.assign(data, { readHealthContext: noIO });
    });
    const task = restoreConversationTask({
      taskType: f.options.task.taskType,
      taskVersion,
    })!;
    const shared = taskVersion.endsWith('p1');
    const historical = ['86', '87', '88', '89'].includes(taskVersion);
    const health = f.options.tools.find(
      tool => tool.id === appDataReads.health,
    )!;
    // Rebuild the stored identity from the original flat input and description,
    // independently of the current task's tool selection and wrappers.
    const tools = f.options.tools.map(tool =>
      tool === health && (shared || historical)
        ? {
            ...tool,
            description: healthContextToolDescription('rag', 'duration'),
          }
        : tool,
    );
    const invocation = f.descriptor.reconstruction.invocation as Record<
      string,
      unknown
    >;
    invocation.task = JSON.parse(JSON.stringify(task));
    f.descriptor.exactInput = continuationInput({ ...f.options, tools, task });
    const restored = await restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    const run = conversationWorkflowEvidenceCache(restored.options);
    expect(continuationInput(run)).toBe(f.descriptor.exactInput);
    expect(run.task.taskVersion).toBe(taskVersion);
    expect(
      run.task.systemPrompt.includes('positive integer count and unit'),
    ).toBe(shared);
    expect(run.task.systemPrompt.includes('user’s quantity and unit')).toBe(
      historical,
    );
    const reader = run.tools.find(tool => tool.id === appDataReads.health)!;
    expect(reader.inputSchema).toEqual(health.inputSchema);
    expect(Boolean(reader.nativeArgumentCorrection)).toBe(shared);
    const [declaration] = conversationToolDefinitionsForProvider(
      [reader],
      run.provider.capabilities,
    );
    if (shared) {
      expect(declaration?.inputSchema).toHaveProperty(
        'properties.period.anyOf',
      );
      expect(declaration?.inputSchema).not.toHaveProperty('properties.days');
    } else {
      expect(fingerprint({ task: run.task, declaration })).toBe(
        saved[taskVersion],
      );
      expect(declaration?.inputSchema).toHaveProperty('properties.days');
      expect(declaration?.inputSchema).toHaveProperty('properties.window');
      expect(declaration?.inputSchema).not.toHaveProperty('properties.period');
    }
    expect(f.local.searchedChunks).toEqual([]);
    expect(f.search).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
  },
);
