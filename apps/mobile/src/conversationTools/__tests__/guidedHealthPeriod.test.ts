import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { NativeModules } from 'react-native';
import { guidedConversationPeriod } from '../guidedHealthPeriod';
import { parseHealthContextToolInput } from '../healthContextTool';
import {
  healthContextToolDefinition,
  withNativeHealthDayMinimum,
} from '../healthContextToolDefinition';
import {
  freshGuidedLookup,
  guidedLookupTools,
  guidedReadOptions,
} from '../../ragConversation/guidedLookupTask';
import { restoreConversationTask } from '../../ragConversation/conversationTaskVersions';
import { freshConversationTask } from '../../ragConversation/freshConversationTask';
import { freshCompactOrdinaryConversationTask } from '../../ragConversation/compactOrdinaryConversation';
import type { RagConversationRunOptions } from '../../ragConversation/service';

const domain: EvidenceSearchTool = {
  ...healthContextToolDefinition('rag'),
  parseInput: value => parseHealthContextToolInput(value, true),
  search: jest.fn(),
};
const apple = withNativeHealthDayMinimum(domain);
const guided = guidedConversationPeriod(apple);
const duration = (count: number, unit: string) => ({
  mode: 'duration',
  recent: { count, unit },
});
const relative = {
  period: duration(2, 'weeks'),
  topics: ['sleep'],
  detail: 'daily',
};
const dates = {
  fromInclusive: '2026-01-03T00:00:00+09:00',
  toExclusive: '2026-01-05T00:00:00+09:00',
  timeZone: 'Asia/Seoul',
};
const exact = { mode: 'dates', fixedDates: dates };
const previous = NativeModules.OrotProviderDiagnostics;
afterEach(() => {
  NativeModules.OrotProviderDiagnostics = previous;
});

test('a single guided period keeps the reader, canonical schema and exact scope', () => {
  expect(guided.inputSchema).toBe(apple.inputSchema);
  expect(guided.search).toBe(apple.search);
  expect(Object.keys(guided.nativeToolInputSchema!.properties!)).toEqual([
    'period',
    'topics',
    'numeric',
    'detail',
  ]);
  const flat = { days: 14, topics: ['sleep'], detail: 'daily' };
  expect(guided.parseInput(relative)).toEqual(flat);
  expect(
    guided.parseInput({ ...relative, period: duration(14, 'days') }),
  ).toEqual(flat);
  expect(guided.parseInput(flat)).toEqual(flat);
  expect(guided.parseInput({ ...relative, period: exact })).toEqual({
    window: dates,
    topics: ['sleep'],
    detail: 'daily',
  });
  expect(guided.parseInput({})).toEqual(apple.parseInput({}));
  expect(apple.parseInput(relative)).toBeUndefined();
  expect(guidedConversationPeriod(domain).parseInput(relative)).toEqual(flat);
  expect(guided.search).not.toHaveBeenCalled();
});

test('guided fixed dates retain the offered heart-rate category and its measurement scope', () => {
  const window = { ...dates, heartRate: 'workout_heart_rate' };
  const period = { ...exact, fixedDates: window };
  const read = guided.parseInput({ period })!;
  expect(read).toEqual({ window, topics: ['measurements'], detail: 'summary' });
  expect(guided.parseInput({ period, topics: ['sleep'] })).toBeUndefined();
  const correct = guided.nativeArgumentCorrection!({
    period,
    detail: 'invalid',
  })!;
  expect(correct(read)).toBe(true);
  expect(
    correct({ ...read, window: { ...dates, heartRate: 'ordinary_average' } }),
  ).toBe(false);
  // What one category covers is said on its own field, in every period shape.
  const heartRate = (tool: typeof guided) =>
    JSON.stringify(tool.nativeToolInputSchema).includes(
      'One category for at most 31 days',
    );
  expect(heartRate(guided)).toBe(true);
  expect(guided.description).toBe(apple.description);
  const limited = guidedConversationPeriod({
    ...apple,
    inputSchema: healthContextToolDefinition('rag', false).inputSchema,
  });
  expect(heartRate(limited)).toBe(false);
});

test.each([
  { ...relative, days: 14 },
  { ...relative, window: dates },
  { days: 14, window: dates },
  { period: { ...exact, recent: relative.period.recent } },
  { period: { ...exact, mode: 'duration' } },
  { period: duration(0, 'days') },
  { period: duration(0.5, 'weeks') },
  { period: duration(Number.MAX_SAFE_INTEGER, 'weeks') },
  { period: duration(2, 'months') },
  { period: { ...exact, fixedDates: { ...dates, timeZone: 'not-a-zone' } } },
  {
    period: {
      ...exact,
      fixedDates: { ...dates, toExclusive: dates.fromInclusive },
    },
  },
  { ...relative, topics: ['other'] },
  { ...relative, detail: 'other' },
])('rejects malformed or conflicting periods and record types %#', args => {
  expect(guided.parseInput(args)).toBeUndefined();
});

test('correcting a detail cannot add, discard or change a requested comparison or source', () => {
  const numeric = 'diff:2026-01-01,2026-01-08,2026-01-08,2026-01-15';
  const select = { ...relative, numeric };
  const plain = guided.parseInput(relative)!;
  const parsed = guided.parseInput(select)!;
  expect(parsed.numeric).toHaveProperty('comparison');
  const canRepair = (values: Record<string, string>) =>
    guided.nativeArgumentCorrection!({
      ...relative,
      ...values,
      detail: 'bad',
    })!;
  expect(canRepair({ numeric })(parsed)).toBe(true);
  expect(canRepair({ numeric })(plain)).toBe(false);
  expect(canRepair({})(parsed)).toBe(false);
  expect(
    canRepair({ numeric })(
      guided.parseInput({
        ...relative,
        numeric: numeric.replace('01-15', '01-16'),
      })!,
    ),
  ).toBe(false);
  expect(canRepair({ numeric: 'invalid' })).toBeUndefined();
  expect(canRepair({ source: 'unavailable' })).toBeUndefined();
  expect(guided.nativeArgumentCorrection!({ topics: null })).toBeUndefined();
});

test('a repair can change invalid detail but never scope and only emits closed reasons', () => {
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  const check = guided.nativeArgumentCorrection!({
    ...relative,
    detail: 'sensitive-value',
  })!;
  const parsed = guided.parseInput(relative)!;
  expect(check(parsed)).toBe(true);
  expect(check({ ...parsed, days: 13 })).toBe(false);
  expect(check({ ...parsed, topics: ['medications'] })).toBe(false);
  expect(check(guided.parseInput({ period: exact, topics: ['sleep'] })!)).toBe(
    false,
  );
  expect(
    guided.nativeArgumentCorrection!({ ...relative, days: 14 }),
  ).toBeUndefined();
  expect(
    guided.nativeArgumentCorrection!({ period: duration(-1, 'weeks') }),
  ).toBeUndefined();
  guided.nativeArgumentCorrection!({ 'private-field': 'private-value' });
  expect(report.mock.calls.map(row => row[2])).toEqual([
    'detail_invalid',
    'scope_changed',
    'scope_changed',
    'scope_changed',
    'exclusive_period',
    'period_shape',
    'unknown_field',
  ]);
  expect(JSON.stringify(report.mock.calls)).not.toMatch(/sensitive|private/);
});

function options(remote = false, guidedProvider = true, compactPrompt = true) {
  return {
    workflow: {
      execution: { remoteProcessing: remote },
      provider: {
        capabilities: {
          toolCalling: true,
          processing: remote ? 'remote' : 'on-device',
          nativeToolIntegerMinimum: guidedProvider,
          ...(compactPrompt ? { compactConversationPrompt: true } : {}),
        },
      },
      tools: [guidedProvider ? apple : domain],
    },
    entryIntent: 'conversation',
    authoredCurrentRequest: true,
  } as unknown as RagConversationRunOptions;
}

test('fresh text shares guidance and replay keeps each historical contract', () => {
  const current = options();
  const compact = freshGuidedLookup(current);
  const full = freshGuidedLookup({ ...current, authoredCurrentRequest: false });
  expect([full.taskVersion, compact.taskVersion]).toEqual(['86p1', '87p1']);
  for (const task of [compact, full]) {
    expect(task.systemPrompt).toContain('mode:"duration"');
    expect(task.systemPrompt).not.toContain(
      'For a requested period, use an explicit',
    );
    expect(restoreConversationTask(task)).toBe(task);
    expect(
      guidedLookupTools(task, current.workflow.tools)[0]?.nativeToolInputSchema,
    ).toEqual(guided.nativeToolInputSchema);
  }
  // The declared capability picks the prompt, wherever the model runs.
  for (const remote of [false, true])
    for (const guidedProvider of [false, true]) {
      const select = (compactPrompt: boolean) =>
        freshGuidedLookup(options(remote, guidedProvider, compactPrompt));
      expect(select(true)).toBe(compact);
      expect(select(false)).toBe(full);
    }
  for (const task of [
    freshConversationTask,
    freshCompactOrdinaryConversationTask,
  ]) {
    expect(restoreConversationTask(task)).toBe(task);
    expect(guidedLookupTools(task, current.workflow.tools)).toBe(
      current.workflow.tools,
    );
    expect(task.systemPrompt).not.toContain('mode:"duration"');
  }
});

test('the host observes the admission reason even if its consumer is absent', () => {
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  const current = options();
  const prior = jest.fn();
  const selection = guidedReadOptions(freshGuidedLookup(current), {
    ...current.workflow,
    onNativeToolDenial: prior,
  });
  if (!('onNativeToolDenial' in selection))
    throw Error('Missing admission observer');
  selection.onNativeToolDenial?.('source_denied');
  expect(prior).toHaveBeenCalledWith('source_denied');
  expect(report.mock.calls).toEqual([['rag', 'admission', 'source_denied']]);
});
