import { ActionSheetIOS, AppState } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { installNativeModule } from '../../../test-support/installNativeModule';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import { gate } from '../../../test-support/deferred';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
} from '../../providers/apiKey/testSupport/syntheticApiHttp';
import {
  anthropicEncounter,
  withAnthropicRecordingDetail,
} from '../testSupport/ownedAnthropicRecordingDetail';
import { reviewCopy } from '../strings';

function serializedTranscriptBlock(init: RequestInit | undefined) {
  if (typeof init?.body !== 'string') throw new Error('Expected JSON request');
  const body = JSON.parse(init.body) as {
    model: string;
    messages: { role: string; content: { type: string; text?: string }[] }[];
  };
  expect(body.model).toBe(anthropicEncounter.modelId);
  const blocks = body.messages.flatMap(({ role, content }) =>
    role === 'user' ? content : [],
  );
  const matching = blocks.flatMap(block => {
    if (block.type !== 'text' || !block.text?.startsWith('{')) return [];
    const value: unknown = JSON.parse(block.text);
    if (typeof value !== 'object' || value === null || !('segments' in value))
      return [];
    return [value.segments];
  });
  expect(matching).toHaveLength(1);
  return matching[0];
}

const wireResponse = (value: unknown) =>
  ({
    status: 200,
    async json() {
      return value;
    },
  }) as Response;

function candidateReply(segment: TranscriptEvidenceSegment, terminal: boolean) {
  return wireResponse({
    type: 'message',
    stop_reason: 'end_turn',
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          type: 'result',
          value: {
            candidates: [
              {
                kind: terminal ? 'plan' : 'medication',
                speaker: 'unknown',
                text: segment.text,
                evidence: [
                  {
                    segmentId: segment.id,
                    startOffset: 0,
                    endOffset: segment.text.length,
                    quote: segment.text,
                  },
                ],
              },
            ],
          },
          citations: [segment.id],
        }),
      },
    ],
  });
}

test.each(['save and reopen', 'revoke before the second page'] as const)(
  'Anthropic saved detail with exact scoped Settings grant: %s',
  async mode => {
    const originalCrypto = Object.getOwnPropertyDescriptor(
      globalThis,
      'crypto',
    );
    const originalState = AppState.currentState;
    const denyNative = jest.fn(() => {
      throw new Error('Synthetic test has no native HTTP or model execution');
    });
    const restoreNative = installNativeModule('HttpEventStreamModule', {
      start: denyNative,
      cancel: denyNative,
    });
    AppState.currentState = 'active';
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues: (bytes: Uint8Array) =>
          require('node:crypto').randomFillSync(bytes),
      },
    });
    let catalogGets = 0;
    const pages: unknown[] = [];
    let ordered: readonly TranscriptEvidenceSegment[] = [];
    const pageEntered = gate();
    const releasePage = gate();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const endpoint = String(url);
      expect(init?.headers).toMatchObject({
        authorization: 'Bearer ' + syntheticAnthropicKey,
      });
      if (
        endpoint === 'https://api.anthropic.com/v1/models?limit=100' &&
        init?.method === 'GET'
      ) {
        expect(++catalogGets).toBe(1);
        return wireResponse({
          has_more: false,
          data: [syntheticAnthropicModel(anthropicEncounter.modelId)],
        });
      }
      if (
        endpoint !== 'https://api.anthropic.com/v1/messages' ||
        init?.method !== 'POST'
      )
        throw new Error('Unexpected synthetic HTTP target');
      const cursor = pages.length;
      const segments = serializedTranscriptBlock(init);
      expect(segments).toEqual(
        ordered
          .slice(cursor * 8, cursor * 8 + 8)
          .map(
            ({
              id,
              transcriptId,
              revision,
              text,
              effectiveAt,
              audioRange,
            }) => ({
              id,
              transcriptId,
              revision,
              text,
              effectiveAt,
              audioRange,
            }),
          ),
      );
      pages.push(segments);
      if (cursor === 0 && mode === 'revoke before the second page') {
        pageEntered.release();
        await releasePage.wait;
      }
      if (cursor !== 0 && cursor !== 1)
        throw new Error('Unexpected repeated or out-of-order page');
      return candidateReply(ordered[cursor === 0 ? 0 : 8]!, cursor === 1);
    });
    jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation((options, select) => {
        const index = options.options.indexOf(reviewCopy.start);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(options.disabledButtonIndices).not.toContain(index);
        select(index);
      });
    try {
      await withAnthropicRecordingDetail(async fixture => {
        ordered = fixture.ordered;
        expect(ordered).toHaveLength(9);
        const terminal = ordered[8]!;
        expect(terminal.revision).toBe(2);
        try {
          await fireEvent.press(
            await screen.findByTestId('recording-analysis-menu'),
          );
          if (mode === 'revoke before the second page') {
            await pageEntered.wait;
            await act(async () => {
              await fixture.revoke();
              releasePage.release();
            });
            expect(
              await screen.findByText(reviewCopy['consent-denied']),
            ).toBeVisible();
            expect(pages).toHaveLength(1);
            expect(fixture.grantReads()).toBe(1);
            expect(screen.queryByTestId('encounter-save')).toBeNull();
            expect(await fixture.repository.list('health_observation')).toEqual(
              [],
            );
            expect(await fixture.repository.list('evidence_span')).toEqual([]);
            return;
          }
          await screen.findByTestId('encounter-save');
          expect(pages.map(page => (page as unknown[]).length)).toEqual([8, 1]);
          expect(fixture.grantReads()).toBe(2);
          expect(await fixture.repository.list('health_observation')).toEqual(
            [],
          );
          expect(await fixture.repository.list('evidence_span')).toEqual([]);
          await fireEvent.press(
            screen.getByTestId('encounter-select-candidate-0'),
          );
          await fireEvent.press(screen.getByTestId('encounter-save'));
          expect(await screen.findByText(reviewCopy.saved)).toBeVisible();
          const cold = await fixture.reopen();
          expect(await screen.findByText(reviewCopy.saved)).toBeVisible();
          expect(await cold.list('health_observation')).toMatchObject([
            {
              concept: 'encounter_plan',
              value: { kind: 'text', text: terminal.text },
            },
          ]);
          expect(await cold.list('medication_assertion')).toEqual([]);
          const spans = await cold.list('evidence_span');
          expect(spans).toHaveLength(2);
          for (const span of spans)
            expect(span).toMatchObject({
              sourceRecordId: terminal.recordingSourceId,
              text: terminal.text,
              provenance: { source: { sourceIdentifier: terminal.id } },
            });
          expect(spans.map(span => span.locator)).toEqual(
            expect.arrayContaining([
              {
                kind: 'text_range',
                startOffset: 0,
                endOffset: terminal.text.length,
              },
              { kind: 'audio_time_range', ...terminal.audioRange },
            ]),
          );
          expect(pages).toHaveLength(2);
          expect(fixture.grantReads()).toBe(2);
        } finally {
          releasePage.release();
        }
      });
      expect(catalogGets).toBe(1);
      expect(denyNative).not.toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      restoreNative();
      AppState.currentState = originalState;
      if (originalCrypto)
        Object.defineProperty(globalThis, 'crypto', originalCrypto);
      else Reflect.deleteProperty(globalThis, 'crypto');
    }
  },
);
