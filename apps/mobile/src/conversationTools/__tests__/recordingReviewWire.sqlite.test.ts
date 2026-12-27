import {
  chosen,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import {
  scripted,
  call,
  transcriptRead,
  candidates,
  transcript,
  selectedText,
  prepare,
} from '../testSupport/recordingReviewFixtures';
import { recapInput } from '../testSupport/recordingReviewRecapFixtures';
import { encounterPageModel } from '../../encounterReview/encounterPageModel';
import { chatGPTPlanEncounterPage } from '../../encounterReview/chatGPTPlanEncounterPage';
import type { NativePlanPageEntry } from '../../encounterReview/chatGPTPlanPageDispatch';
import { assertNativeStockPlanWire } from '../../encounterReview/testSupport/nativeStockPlanWire';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { readySelection } from '../../aiFeatures/integration/selectedAiProviderResolution';
import {
  appleFoundationModelsNativeBridge,
  appleRecapNativeBridge,
} from '../../providers/apple/nativeBridge';
import { createRecapCompletion } from '../../transcription/recapCompletion';
import {
  serializeApplePage,
  serializeAppleRecapTurn,
} from '../../providers/apple/serializeRequest';

const recordingData = jest.requireMock<typeof import('../recordingReviewData')>(
  '../recordingReviewData',
);
afterEach(() => jest.restoreAllMocks());
describe.each(['Apple page', 'Plan page', 'Apple recap'])('%s', route => {
  test.each([
    'valid',
    'declined',
    'deleted',
    'cancelled',
    'corrected',
    'revoked',
  ])('%s during a shared read', mode =>
    withRecordings(async (data, correct) => {
      const controller = new AbortController();
      let current = true;
      let authorized = true;
      const read = data.readCandidates.bind(data);
      const readCandidates = jest.fn(
        async (...args: Parameters<typeof read>) => {
          const value = await read(...args);
          if (mode === 'revoked') authorized = false;
          if (mode === 'deleted') current = false;
          if (mode === 'corrected') {
            await correct();
            current = false;
          }
          if (mode === 'cancelled') controller.abort();
          return value;
        },
      );
      const local = { ...data, readCandidates };
      jest
        .spyOn(recordingData, 'openRecordingReviewData')
        .mockResolvedValue(local);
      const request = call(
        mode === 'declined'
          ? conversationToolDeclarations.records.id
          : transcriptRead,
      );
      const final = candidates('Synthetic');
      const model = scripted((_, i) => (i === 0 ? request : final));
      const plan = route === 'Plan page';
      const selection = {
        providerId: plan
          ? 'chatgpt-plan:generated-account:generated-model'
          : 'apple-foundation-models',
        modelId: 'generated-model',
      };
      const provider = {
        ...model.provider,
        id: selection.providerId,
        capabilities: {
          ...model.provider.capabilities,
          structuredOutput: !plan,
        },
      };
      const consent = {
        authorize: async () =>
          authorized ? ('authorized' as const) : ('renewal_required' as const),
        isAuthorizationCurrent: () => current && authorized,
        subscribeAuthorizationInvalidation: () => () => {},
      };
      const entries: NativePlanPageEntry[] = [];
      // Local authorization is the live page receipt, not a remote grant.
      const bindPage = jest.fn(() => authorized);
      const config = {
        selected: {
          status: 'ready' as const,
          selection,
          provider,
          modelId: selection.modelId,
          remoteProcessing: plan,
          recipient: plan ? 'generated-recipient' : 'on-device',
          option: {
            provider,
            modelId: selection.modelId,
            displayName: 'Synthetic',
            privacyBoundary: plan
              ? ('selected-context-remote' as const)
              : ('on-device' as const),
            availability: { status: 'available' as const },
          },
        },
        sourceId: chosen,
        executionId: 'synthetic-run',
        consent,
        selectionCurrent: () => current,
        current: () => current,
        bindPage,
        native: {
          async prepare(entry: NativePlanPageEntry) {
            entries.push(entry);
            return {
              cancel: jest.fn(),
              admitAndSubmit: () => ({
                stop: jest.fn(),
                terminal: Promise.resolve(
                  entries.length === 1
                    ? { text: '', call: request.toolCalls[0]! }
                    : { text: final.text },
                ),
              }),
            };
          },
        },
      };
      const expected = mode === 'valid' ? 2 : 1;
      if (route === 'Apple recap') {
        const input = recapInput();
        const option = createAppleSelectionOption('available', 4096);
        const selected = readySelection(
          { providerId: option.provider.id, modelId: option.modelId },
          [option],
        );
        jest
          .spyOn(appleFoundationModelsNativeBridge, 'getAvailability')
          .mockResolvedValue({ status: 'available' });
        const bridge = jest
          .spyOn(appleRecapNativeBridge, 'generate')
          .mockImplementation(async wire => {
            if (wire.messages.length === 2) {
              expect(serializeAppleRecapTurn(wire).toolNames).toEqual(
                prepare(data, 'recording-recap').offer.offered,
              );
              return request;
            }
            const body = wire.messages[1];
            if (body?.role !== 'user') throw new Error('Missing recap input');
            const { requestRef } = JSON.parse(String(body.content));
            return {
              text: JSON.stringify({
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
              toolCalls: [],
              finishReason: 'complete',
            };
          });
        const completion = createRecapCompletion({
          loadInput: async () => input,
          loadCurrent: async () => (current ? input : null),
          resolveSelected: async () => selected,
          consent,
          localData: async () => local,
          onOutcome: jest.fn(),
        });
        const outcome = await completion(
          chosen,
          input.segments,
          controller.signal,
        );
        expect(outcome.status === 'result').toBe(mode === 'valid');
        expect(bridge).toHaveBeenCalledTimes(expected);
        if (mode === 'valid')
          expect(JSON.stringify(bridge.mock.calls[1]![0].messages)).toContain(
            selectedText,
          );
      } else {
        const extract = plan
          ? chatGPTPlanEncounterPage(config)
          : encounterPageModel(config);
        const promise = extract!(
          transcript(),
          0,
          async () => current,
          controller.signal,
        );
        if (mode === 'valid')
          await expect(promise).resolves.toMatchObject([
            { kind: 'plan', speaker: 'unknown' },
          ]);
        else await expect(promise).rejects.toThrow();
        if (plan) {
          expect(model.requests).toHaveLength(0);
          expect(entries).toHaveLength(expected);
          assertNativeStockPlanWire(entries[0]!.wire);
          expect(
            JSON.parse(entries[0]!.wire.tools!).map(
              (s: string) => JSON.parse(s).name,
            ),
          ).toEqual(prepare(data).offer.offered);
          if (mode === 'valid')
            expect(entries[1]!.wire.continuation).toContain(selectedText);
        } else {
          expect(bindPage).toHaveBeenCalledTimes(
            mode === 'revoked' ? 2 : expected,
          );
          expect(model.requests).toHaveLength(expected);
          expect(serializeApplePage(model.requests[0]!).toolNames).toEqual(
            prepare(data).offer.offered,
          );
          if (mode === 'valid')
            expect(
              JSON.stringify(
                serializeApplePage(model.requests[1]!).nativeToolResults,
              ),
            ).toContain(selectedText);
        }
      }
      expect(readCandidates).toHaveBeenCalledTimes(mode === 'declined' ? 0 : 1);
    }),
  );
});
