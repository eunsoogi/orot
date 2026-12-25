import '../../../test-support/mocks/memoryDatabase';
import type { RecapInput } from '@orot/domain';
import {
  recapInput,
  wireOutput,
} from '../../../../../packages/agent-runtime/__tests__/recap-fixtures';
import { readySelection } from '../../aiFeatures/integration/selectedAiProviderResolution';
import { createReportModel } from '../../aiFeatures/integration/testSupport/reportRoutes';
import {
  localData,
  memoryRecord,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  appleFoundationModelsNativeBridge,
  appleRecapNativeBridge,
} from '../../providers/apple/nativeBridge';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { createRecapCompletion } from '../recapCompletion';

const transcript = conversationToolIds.recordingTranscript;
const query = { query: 'Synthetic' };

const completion = (
  input: RecapInput,
  selected: ReturnType<typeof readySelection>,
  loadCurrent = async () => input,
) =>
  createRecapCompletion({
    loadInput: async () => input,
    loadCurrent,
    resolveSelected: async () => selected,
    consent: { authorize: async () => 'authorized' },
    localData: async () => localData([memoryRecord(1)]).data,
    onOutcome: async () => {},
  });

/** One recap of a changed or unchanged recording. Its caller, like the app,
 * keeps its own signal open after the recap ended. */
async function recap(
  first: 'answer' | ((offered: string[]) => { name: string; args: object }),
  changed = false,
  /** The first reply ends at its output limit. */
  cut = false,
) {
  const input = recapInput();
  const answer = JSON.stringify(wireOutput(input));
  const model = await createReportModel(
    'private-cloud-compute',
    (body, sent) => {
      if (cut && sent === 0) return { cut: 'output', text: '{' };
      const index = cut ? sent - 1 : sent;
      if (index > 0 || first === 'answer') return answer;
      const tools: { name: string }[] = JSON.parse(body).tools;
      const { name, args } = first(tools.map(tool => tool.name));
      return { id: 'recap-call', name, arguments: args as never };
    },
  );
  const current = async (): Promise<RecapInput> =>
    changed && model.bodies.length
      ? {
          ...input,
          questions: [{ ...input.questions[0]!, revision: 'changed' }],
        }
      : input;
  const run = completion(
    input,
    selectedTextProvider(model.provider, true, model.modelId),
    current,
  );
  const caller = new AbortController();
  const outcome = await run(
    input.recordingSourceId,
    input.segments,
    caller.signal,
  );
  return {
    status: outcome.status,
    requests: model.bodies.length,
    pending: model.pendingCalls(),
  };
}

test('a recap that was cut and then reads its transcript leaves no native tool call behind', async () => {
  const read = () => ({ name: transcript, args: query });
  expect(await recap(read, false, true)).toEqual({
    status: 'result',
    requests: 3,
    pending: 0,
  });
});

// The native store refuses every Apple request once 16 calls wait in it.
describe('Private Cloud Compute', () => {
  test.each([
    ['answers without a read', 'answer', false, 'result', 1],
    [
      'reads its transcript',
      () => ({ name: transcript, args: query }),
      false,
      'result',
      2,
    ],
    [
      'asks for another record',
      (offered: string[]) => ({
        name: offered.find(name => name !== transcript)!,
        args: query,
      }),
      false,
      'consent_required',
      1,
    ],
    [
      'sends arguments that cannot be read',
      () => ({ name: transcript, args: { unknown: 1 } }),
      false,
      'invalid_output',
      1,
    ],
    [
      'calls a tool while the recording changes',
      () => ({ name: transcript, args: query }),
      true,
      'stale_source',
      1,
    ],
  ] as const)(
    'a recap that %s leaves no native tool call behind',
    async (_name, first, changed, status, requests) => {
      expect(await recap(first, changed)).toEqual({
        status,
        requests,
        pending: 0,
      });
    },
  );
});

test('a recap on the device cancels the tool call that it did not answer', async () => {
  const input = recapInput();
  let asked = '';
  jest
    .spyOn(appleFoundationModelsNativeBridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  jest
    .spyOn(appleRecapNativeBridge, 'generate')
    .mockImplementation(async (request, requestId) => {
      asked = requestId;
      return {
        text: '',
        toolCalls: [
          { id: 'recap-call', name: request.tools![0]!.name, arguments: {} },
        ],
        finishReason: 'tool_calls',
      };
    });
  const cancel = jest
    .spyOn(appleFoundationModelsNativeBridge, 'cancel')
    .mockImplementation(() => {});
  const option = createAppleSelectionOption('available', 4096);
  const selected = readySelection(
    { providerId: option.provider.id, modelId: option.modelId },
    [option],
  );
  const caller = new AbortController();
  expect(
    await completion(input, selected)(
      input.recordingSourceId,
      input.segments,
      caller.signal,
    ),
  ).toMatchObject({ status: 'invalid_output' });
  expect(asked).not.toBe('');
  expect(cancel.mock.calls).toEqual([[asked]]);
});
