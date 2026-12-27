import type { LanguageModelRequest } from '@orot/model-runtime';
import { prepareTextOffer } from '../../aiFeatures/integration/testSupport/conversationPreparedOffer';
import { textRequests } from '../../aiFeatures/integration/testSupport/conversationToolOfferRequests';
import { nativeLikeTokenCounter } from '../../providers/apple/testSupport/nativeLikeTokenCounter';
import { restoreConversationTask } from '../conversationTaskVersions';
import { guidedLookupTools } from '../guidedLookupTask';
import {
  savingGuidance,
  takesSavingGuidance,
  versionUnderSavingGuidance,
  withSavingGuidance,
} from '../savingGuidanceTask';
import { ragConversationTask } from '../task';
import type { RagConversationRunOptions } from '../service';

const onDeviceWindow = 8192;
const systemText = (request: LanguageModelRequest) =>
  request.messages
    .filter(message => message.role === 'system')
    .map(message => ('content' in message ? message.content : ''))
    .map(content => (typeof content === 'string' ? content : ''))
    .join('\n');

async function size(request: LanguageModelRequest) {
  const counter = nativeLikeTokenCounter();
  const counts = await counter.countPieces(counter.requestPieces(request));
  return counts.reduce((total, count) => total + count, 0);
}

/** The same request as it was sent before the guidance existed. */
const withoutGuidance = (request: LanguageModelRequest) =>
  ({
    ...request,
    messages: request.messages.map(message =>
      'content' in message && typeof message.content === 'string'
        ? {
            ...message,
            content: message.content.replace(` ${savingGuidance}`, ''),
          }
        : message,
    ),
  }) as LanguageModelRequest;

describe.each(Object.entries(textRequests))('%s', (_name, offered) => {
  test.each([
    ['on the device', { ...offered, remote: false }],
    ['behind a remote route', { ...offered, remote: true }],
  ])('carries the guidance once %s', async (_route, request) => {
    if (request.remote && request.observer.photoInput) return;
    const { firstRequest } = await prepareTextOffer(request);
    expect(systemText(firstRequest).split(savingGuidance)).toHaveLength(2);
    const before = await size(withoutGuidance(firstRequest));
    const after = await size(firstRequest);
    expect(before).toBeLessThan(after);
    // Only the on-device model has this window.
    if (!request.remote && before <= onDeviceWindow)
      expect(after).toBeLessThanOrEqual(onDeviceWindow);
  });
});

test('a saved request replays the text it was sent with', () => {
  const identity = { taskType: 'rag_conversation', taskVersion: '89p1' };
  identity.taskType = ragConversationTask.taskType;
  const before = restoreConversationTask(identity)!;
  expect(before.systemPrompt).not.toContain(savingGuidance);
  const after = restoreConversationTask({
    ...identity,
    taskVersion: withSavingGuidance(before).taskVersion,
  })!;
  expect(after.systemPrompt).toBe(`${before.systemPrompt} ${savingGuidance}`);
  expect(versionUnderSavingGuidance(after.taskVersion)).toBe('89p1');
  expect(versionUnderSavingGuidance('89p1')).toBeUndefined();
  expect(
    restoreConversationTask({ ...identity, taskVersion: 'unknown-notes' }),
  ).toBeUndefined();
});

test('the guidance leaves the lookup contract of its task unchanged', () => {
  const task = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '86p1',
  })!;
  const tools = [{ id: 'synthetic', nativeToolIntegerMinimum: true }] as never;
  expect(guidedLookupTools(withSavingGuidance(task), tools)).toEqual(
    guidedLookupTools(task, tools),
  );
});

test.each([
  [{}, true],
  [{ entryIntent: 'conversation' }, true],
  [{ entryIntent: 'possibilities' }, false],
  [{ typedPossibilityReport: true }, false],
  [{ explicitPossibilityChoice: true }, false],
])('only an ordinary reply takes the guidance: %j', (options, takes) => {
  expect(takesSavingGuidance(options as RagConversationRunOptions)).toBe(takes);
});
