import { pairRows } from '../../../test-support/pairRows';
import type { ToolCall } from '@orot/model-runtime';
import {
  chosen,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { selectedFileTurn } from '../../aiFeatures/integration/testSupport/selectedFileTurnFixture';
import {
  fileReply,
  fileTurnModels,
  readOtherRecords,
} from '../../aiFeatures/integration/testSupport/selectedFileTurnModels';
import { chatGPTPlanEncounterPage } from '../../encounterReview/chatGPTPlanEncounterPage';
import type { NativePlanPageEntry } from '../../encounterReview/chatGPTPlanPageDispatch';
import { encounterPageModel } from '../../encounterReview/encounterPageModel';
import { assertNativeStockPlanWire } from '../../encounterReview/testSupport/nativeStockPlanWire';
import { serializeApplePage } from '../../providers/apple/serializeRequest';
import {
  endlessInputs,
  endlessToolCaller,
  expectOneFinalStep,
  expectToolsNamedOnce,
  refusedCall,
  refusedTool,
} from '../testSupport/endlessToolCalls';
import {
  candidates,
  extract,
  scripted,
  transcript,
  transcriptRead,
} from '../testSupport/recordingReviewFixtures';
import {
  recap,
  recapAnswer,
} from '../testSupport/recordingReviewRecapFixtures';

const recordingData = jest.requireMock<typeof import('../recordingReviewData')>(
  '../recordingReviewData',
);
afterEach(() => jest.restoreAllMocks());

const plan = [{ kind: 'plan', speaker: 'unknown' }];
const found = () => candidates('Synthetic').text;
const files = pairRows(endlessInputs, fileTurnModels).map(
  ([[input, calls], kind]) => [input, kind, calls] as const,
);

/** Another record's read, with arguments every adapter accepts. */
const otherRecords = (input: (typeof files)[number][0], index: number) => ({
  ...readOtherRecords,
  id: `call-${index}`,
  arguments: { query: input === 'the same input' ? 'items' : `items ${index}` },
});

test.each(files)(
  'a file question answers a model that repeats a refused tool: %s, %s',
  (input, kind, calls) =>
    withRecordings(async data => {
      let made = 0;
      const turn = selectedFileTurn(kind, data, {
        reply(index) {
          if (index > 60) throw new Error('The turn has no bound.');
          const body = JSON.parse(turn.requests[index]!);
          const choice = body.toolChoice ?? body.tool_choice?.type;
          return choice !== 'none' &&
            turn.toolNames[index]!.includes(readOtherRecords.name)
            ? otherRecords(input, ++made)
            : fileReply();
        },
      });
      turn.allow();
      await expect(turn.ask('txt')).resolves.toMatchObject({
        status: 'answer',
      });
      expect(made).toBe(calls);
      expect(turn.requests).toHaveLength(calls + 1);
      expectToolsNamedOnce(turn.requests, []);
      turn.store.dispose();
    }),
);

test.each(endlessInputs)(
  'recording candidates answer a model that repeats a refused tool: %s',
  (input, calls) =>
    withRecordings(async data => {
      const model = endlessToolCaller(input, found);
      const { provider } = scripted(model.reply);
      await expect(extract(data, provider).result).resolves.toMatchObject(plan);
      expectOneFinalStep(model, calls, [transcriptRead]);
    }),
);

test.each(endlessInputs)(
  'a recording recap answers a model that repeats a refused tool: %s',
  (input, calls) =>
    withRecordings(async data => {
      const model = endlessToolCaller(
        input,
        () => recapAnswer('Synthetic').text,
      );
      const { provider } = scripted(model.reply);
      await expect(recap(data, provider)).resolves.toMatchObject({
        status: 'result',
      });
      expectOneFinalStep(model, calls, [transcriptRead]);
    }),
);

/** The page routes: the native owner proves every request it submits. */
function page(providerId: string, model: ReturnType<typeof endlessToolCaller>) {
  const remote = providerId !== 'apple-foundation-models';
  const selection = { providerId, modelId: 'generated-model' };
  const { provider: base } = scripted(model.reply);
  const provider = {
    ...base,
    id: providerId,
    capabilities: { ...base.capabilities, structuredOutput: !remote },
  };
  return {
    selected: {
      status: 'ready' as const,
      selection,
      provider,
      modelId: selection.modelId,
      remoteProcessing: remote,
      recipient: remote ? 'generated-recipient' : 'on-device',
      option: {
        provider,
        modelId: selection.modelId,
        displayName: 'Synthetic',
        privacyBoundary: remote
          ? ('selected-context-remote' as const)
          : ('on-device' as const),
        availability: { status: 'available' as const },
      },
    },
    sourceId: chosen,
    executionId: 'synthetic-run',
    consent: {
      authorize: async () => 'authorized' as const,
      isAuthorizationCurrent: () => true,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    selectionCurrent: () => true,
  };
}
const read = (extraction: ReturnType<typeof encounterPageModel>) =>
  extraction(transcript(), 0, async () => true, new AbortController().signal);

test.each(endlessInputs)(
  'an on-device recording page keeps only the last result and lists no tool at the end: %s',
  (input, calls) =>
    withRecordings(async data => {
      jest
        .spyOn(recordingData, 'openRecordingReviewData')
        .mockResolvedValue(data);
      const model = endlessToolCaller(input, found);
      const config = page('apple-foundation-models', model);
      await expect(
        read(encounterPageModel({ ...config, bindPage: () => true })),
      ).resolves.toMatchObject(plan);
      expectOneFinalStep(model, calls, [transcriptRead]);
      const [first, last] = [model.requests[0]!, model.requests.at(-1)!].map(
        request => serializeApplePage(request),
      );
      expect(last).toMatchObject({
        mode: 'structured',
        prompt: first!.prompt,
        nativeToolCalls: [{ name: refusedTool }],
        nativeToolResults: [{ result: { status: 'nothing_to_act_on' } }],
      });
    }),
);

test.each(endlessInputs)(
  'a ChatGPT recording page submits the final step with the policy its native owner accepts: %s',
  (input, calls) =>
    withRecordings(async data => {
      jest
        .spyOn(recordingData, 'openRecordingReviewData')
        .mockResolvedValue(data);
      const entries: NativePlanPageEntry[] = [];
      const extraction = chatGPTPlanEncounterPage({
        ...page(
          'chatgpt-plan:generated-account:generated-model',
          endlessToolCaller(input, found),
        ),
        current: () => true,
        native: {
          async prepare(entry) {
            if (entries.push(entry) > 60)
              throw new Error('The turn has no bound.');
            const call: ToolCall = refusedCall(input, entries.length);
            return {
              cancel: jest.fn(),
              admitAndSubmit: () => ({
                stop: jest.fn(),
                terminal: Promise.resolve(
                  entry.wire.tools ? { text: '', call } : { text: found() },
                ),
              }),
            };
          },
        },
      });
      await expect(read(extraction!)).resolves.toMatchObject(plan);
      expect(entries).toHaveLength(calls + 1);
      expectToolsNamedOnce(
        entries.map(({ wire }) => wire),
        [transcriptRead],
      );
      const [first, last] = [entries[0]!.wire, entries.at(-1)!.wire];
      const { instruction, transcript: spoken, citations, schema } = first;
      const body = { instruction, transcript: spoken, citations, schema };
      expect(last).toMatchObject(body);
      expect(last.tools).toBeUndefined();
      expect(last.continuation).toContain('nothing_to_act_on');
      assertNativeStockPlanWire(last);
    }),
);
