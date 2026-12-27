import {
  recapInput,
  wireOutput,
} from '../../../../../../packages/agent-runtime/__tests__/recap-fixtures';
import {
  appleFoundationModelsNativeBridge,
  appleRecapNativeBridge,
} from '../../../providers/apple/nativeBridge';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { createRecapCompletion } from '../../../transcription/recapCompletion';
import { readySelection } from '../selectedAiProviderResolution';
import { isCut, orCut } from './cutReply';
import { createReportModel, type ReportRoute } from './reportRoutes';
import { staySilent, stopControl, type SilentPoint } from './silentReply';

/** The device model reads opaque references through its own recap bridge. */
function deviceRecap(silent?: SilentPoint) {
  jest
    .spyOn(appleFoundationModelsNativeBridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const sent = jest
    .spyOn(appleRecapNativeBridge, 'generate')
    .mockImplementation(async request => {
      if (silent) await staySilent(silent, silent);
      const [, asked] = request.messages;
      if (asked?.role !== 'user') throw new Error('Missing recap input');
      const { requestRef } = JSON.parse(String(asked.content));
      const reply = orCut(
        JSON.stringify(request),
        JSON.stringify({
          requestRef,
          items: [
            {
              kind: 'question',
              preparedQuestionRef: 'q0',
              status: 'not_found',
              speechRefs: [],
            },
          ],
        }),
      );
      if (isCut(reply))
        throw Object.assign(new Error('private'), { code: 'INCOMPLETE_REPLY' });
      return { text: reply, toolCalls: [], finishReason: 'complete' };
    });
  const option = createAppleSelectionOption('available', 4096);
  return {
    selected: readySelection(
      { providerId: option.provider.id, modelId: option.modelId },
      [option],
    ),
    requests: () => sent.mock.calls.length,
  };
}

/** Creates the recap of one recording. Returns the request count. */
export async function recapReport(route: ReportRoute, silent?: SilentPoint) {
  const input = recapInput();
  const model = await createReportModel(
    route,
    () => JSON.stringify(wireOutput(input)),
    silent,
  );
  const { selected, requests } =
    route === 'on-device'
      ? deviceRecap(silent)
      : {
          selected: selectedTextProvider(model.provider, true, model.modelId),
          requests: () => model.bodies.length,
        };
  const outcome = await createRecapCompletion({
    loadInput: async () => input,
    loadCurrent: async () => input,
    resolveSelected: async () => selected,
    consent: { authorize: async () => 'authorized' },
    onOutcome: async () => {},
  })(input.recordingSourceId, input.segments, stopControl().signal);
  if (outcome.status !== 'result') throw new Error(JSON.stringify(outcome));
  return requests();
}
