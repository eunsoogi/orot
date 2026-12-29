import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextToolInput';
import {
  healthContextToolDefinition,
  withNativeHealthDayMinimum,
} from '../../conversationTools/healthContextToolDefinition';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshGuidedLookup, guidedReadOptions } from '../guidedLookupTask';
import { bindPossibilityClinicalRelevance } from '../possibilityClinicalRelevance';
import { streamedEvidenceFixture } from '../testSupport/streamedEvidenceFixture';

test.each([
  [undefined, '86', '88-ordered-p1-prefix'],
  ['conversation', '87', '89-ordered-p1-prefix'],
] as const)(
  'keeps guided periods across cancellation (entry %s, saved %s, fresh %s)',
  async (entryIntent, savedVersion, freshVersion) => {
    const { fresh, run, requests, events, question } =
      streamedEvidenceFixture();
    const health = withNativeHealthDayMinimum({
      ...healthContextToolDefinition('rag'),
      parseInput: value => parseHealthContextToolInput(value, true),
      search: jest.fn(),
    });
    const workflow = { ...fresh.workflow, tools: [...run.tools, health] };
    const selected = freshGuidedLookup({ ...fresh, entryIntent, workflow });
    expect(selected.taskVersion).toBe(freshVersion);
    expect(restoreConversationTask(selected)).toBe(selected);
    const saved = restoreConversationTask({
      taskType: selected.taskType,
      taskVersion: savedVersion,
    })!;
    expect(saved.systemPrompt).toContain('mode:"duration"');
    expect(saved.systemPrompt).toContain('user’s quantity and unit');
    expect(selected.systemPrompt).toContain('positive integer count and unit');
    expect(selected.systemPrompt).toContain('answerKind before answer');
    expect(saved.requiresEvidenceFromStream).toBeUndefined();
    expect(saved.requiredEvidenceLookupMessages).toBeUndefined();

    const task = bindPossibilityClinicalRelevance(selected, item => item);
    if (!entryIntent) expect(task).not.toBe(selected);
    const options = guidedReadOptions(task, workflow);
    const guided = options.tools.find(tool => tool.id === health.id)!;
    const period = { mode: 'duration', recent: { count: 2, unit: 'weeks' } };
    expect(guided.parseInput({ period })).toMatchObject({ days: 14 });
    expect(guided.parseInput({ period, days: 14 })).toBeUndefined();
    expect(guided.nativeArgumentCorrection).toBeDefined();
    const historical = guidedReadOptions(saved, workflow).tools.find(
      tool => tool.id === health.id,
    );
    expect(historical?.nativeToolInputSchema?.properties).toHaveProperty(
      'detail.enum',
      ['summary', 'weekly', 'daily'],
    );
    expect(guided.nativeToolInputSchema?.properties).toHaveProperty(
      'period.anyOf.0.properties.mode.enum',
      ['duration'],
    );

    const result = await runMultiAgentWorkflow(
      { ...run, task, ...options },
      { onTaskStreamEvent: jest.fn() },
    );
    expect(result.status).toBe('result');
    expect(events).toEqual(['kind', 'cancel', 'required']);
    expect(result.checkpoint).toMatchObject({ modelCalls: 3, toolCalls: 1 });
    const [first, required] = requests.map(request =>
      serializeAppleRequest(request),
    );
    expect(required?.nativeTools).toEqual(first?.nativeTools);
    expect(JSON.stringify(required?.nativeTools)).toContain('fixedDates');
    expect(required?.nativeResponseSchema).toBeUndefined();
    expect(required?.prompt).toBe('user: ' + question);
    expect(required?.instructions).toContain('period.recent');
    expect(required?.instructions).toContain('period.fixedDates');
    expect(required?.instructions).not.toMatch(
      /Omit days and window|answerKind|a2uiFrames/u,
    );
    expect(health.search).not.toHaveBeenCalled();
  },
);
