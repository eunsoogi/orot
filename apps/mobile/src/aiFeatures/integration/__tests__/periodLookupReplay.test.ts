import { conversationToolDefinitionsForProvider } from '../../../../../../packages/agent-runtime/src/multiAgent/guidedSchema';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { restoreConversationTask } from '../../../ragConversation/conversationTaskVersions';
import { continuationInput } from '../../../storage/conversationWorkflowContinuationIdentity';
import { conversationWorkflowEvidenceCache } from '../conversationWorkflowEvidenceCache';
import { fingerprint } from '../evidenceUtils';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';
import { coldRagFactoryFixture } from '../testSupport/coldRagFactoryFixture';
import { noIO } from '../testSupport/conversationToolOfferRequests';

// The tasks of d01f109752 with the one short health description that every
// version now shares, captured when that description was introduced.
// A change to today's factory must not silently change both sides of the test.
const saved: Readonly<Record<string, string>> = {
  '75': '85c03d42c398de46',
  '76': '3a8c3dc7c4778de3',
  '84': '6081c88bd97a448f',
  '85': '22f652f83bae17f4',
  '86': 'c1533bb04576df6c',
  '87': 'dd8c26c3e9ee8087',
  '88': '471512d7931a0c6b',
  '89': 'baa1b744815bde0',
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
    const invocation = f.descriptor.reconstruction.invocation as Record<
      string,
      unknown
    >;
    invocation.task = JSON.parse(JSON.stringify(task));
    f.descriptor.exactInput = continuationInput({ ...f.options, task });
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
