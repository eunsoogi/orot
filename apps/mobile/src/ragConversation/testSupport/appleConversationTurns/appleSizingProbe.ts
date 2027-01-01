import type {
  ContextTokenPiece,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createAppleTurnNativeModule } from './appleTurnNativeModule';
import { scriptedTransport } from './appleTurnScriptedTransport';
import type { AppleTurnTransport } from './appleTurnTransport';

/** All generations are synthetic. An optionally connected host is used
 * exclusively for the shipping SDK countTokens operation. */
export function createMeasuredSleepTransport(
  host?: Pick<AppleTurnTransport, 'countTokens'>,
  controlled?: {
    summaryScale?: number;
    postReadExtra?: number;
    failAfterRead?: number;
  },
) {
  const { transport, payloads } = scriptedTransport();
  const originalStream = transport.stream.bind(transport);
  const originalGenerate = transport.generate.bind(transport);
  let selectedWindow = 8192;
  const availability = transport.availability.bind(transport);
  transport.availability = async () => ({
    ...(await availability()),
    contextWindowTokens: selectedWindow,
  });
  let summaryCalls = 0;
  let postReadSummaries = 0;
  let read = false;
  const summaryText = '이전 합성 대화의 수면 이야기 요약.';
  const summaryResponse = () => ({
    text:
      read && controlled && ++postReadSummaries === controlled.failAfterRead
        ? ''
        : read && controlled
          ? summaryText + ' 계속.'
          : summaryText,
    toolCalls: [],
    finishReason: 'complete' as const,
  });
  transport.generate = async (request, requestId) => {
    if (request.instructions.includes('You condense the earlier part')) {
      summaryCalls++;
      return summaryResponse();
    }
    return originalGenerate(request, requestId);
  };
  const measuredWires: number[] = [];
  const taskSources: LanguageModelRequest[] = [];
  const measuredPieces: Readonly<Record<string, number>>[] = [];
  let refuseEvenFinal = false;
  const plannerCounts: ContextTokenPiece[][] = [];
  // A controlled test model: fixed synthetic counts for instructions, schema
  // and the complete offered tool inventory; measured synthetic text count
  // for each actual prompt. This is neither an SDK count nor a production rule.
  const count = (piece: ContextTokenPiece) => {
    if (piece.kind === 'instructions') return 2500;
    if (piece.kind === 'schema') return 500;
    if (piece.kind === 'tools')
      return Array.isArray(piece.value) && piece.value.length ? 3200 : 0;
    const { nativeLikeTokens } =
      require('../../../providers/apple/testSupport/nativeLikeTokenCounter') as typeof import('../../../providers/apple/testSupport/nativeLikeTokenCounter');
    const text = 'text' in piece ? piece.text : JSON.stringify(piece.value);
    const raw = nativeLikeTokens(text);
    if (
      piece.kind === 'prompt' &&
      text.includes('"turns":') &&
      !text.includes('2026-11-07')
    )
      return raw * (controlled?.summaryScale ?? 1);
    return (
      raw +
      (piece.kind === 'prompt' && text.includes('2026-11-07')
        ? (controlled?.postReadExtra ?? 0)
        : 0)
    );
  };
  transport.countTokens = async pieces => {
    plannerCounts.push([...pieces]);
    return host ? host.countTokens(pieces) : pieces.map(count);
  };
  transport.stream = (request, requestId, packet) => {
    (async () => {
      if (request.instructions.includes('You condense the earlier part')) {
        summaryCalls++;
        setTimeout(
          () => packet({ type: 'completed', response: summaryResponse() }),
          0,
        );
        return;
      }
      const tool = request.nativeTools.find(
        t => t.name === appDataReads.health,
      );
      if (
        request.nativeResponseSchema &&
        (tool || request.nativeToolResults.length)
      ) {
        const { appleRequestPieces } =
          require('../../../providers/apple/contextTokenCounter') as typeof import('../../../providers/apple/contextTokenCounter');
        const source = native.source(requestId)?.request;
        if (!source) throw new Error('No exact serialized source');
        const pieces = appleRequestPieces(source);
        const counts = host
          ? await host.countTokens(pieces)
          : pieces.map(count);
        const countInput = counts.reduce((n, value) => n + value, 0);
        measuredWires.push(countInput);
        measuredPieces.push(
          Object.fromEntries(
            pieces.map((piece, index) => [piece.kind, counts[index]!]),
          ),
        );
        taskSources.push(source);
        // The native host is measurement only, so obtain all four actual
        // application requests even if its count exceeds the declared window.
        // In the deterministic synthetic regression, enforce the declared window.
        if (
          !host &&
          (countInput > selectedWindow ||
            (refuseEvenFinal && request.nativeToolResults.length))
        ) {
          payloads.push(request);
          setTimeout(
            () =>
              packet({
                type: 'error',
                code: 'CONTEXT_LIMIT_EXCEEDED',
                message: 'Synthetic measured model window exceeded.',
              }),
            0,
          );
          return;
        }
      }
      if (!read && request.nativeResponseSchema && tool) {
        read = true;
        payloads.push(request);
        setTimeout(
          () =>
            packet({
              type: 'completed',
              response: {
                text: '',
                finishReason: 'tool_calls',
                toolCalls: [
                  {
                    id: 'synthetic-sleep-read',
                    name: tool.name,
                    arguments: {
                      window: {
                        fromInclusive: '2026-11-06T05:00:00.000Z',
                        toExclusive: '2026-11-20T05:00:00.000Z',
                        timeZone: 'America/New_York',
                      },
                      topics: ['sleep'],
                      detail: 'daily',
                    },
                  },
                ],
              },
            }),
          0,
        );
        return;
      }
      originalStream(request, requestId, packet);
    })().catch(error =>
      packet({
        type: 'error',
        code: 'INVALID_REQUEST',
        message: String(error),
      }),
    );
  };
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );

  return {
    payloads,
    measuredWires,
    measuredPieces,
    taskSources,
    plannerCounts,
    summaryText,
    get summaryCalls() {
      return summaryCalls;
    },
    get read() {
      return read;
    },
    get postReadSummaries() {
      return postReadSummaries;
    },
    reset(window: number, refuse = false) {
      selectedWindow = window;
      read = false;
      postReadSummaries = 0;
      refuseEvenFinal = refuse;
      payloads.splice(0);
      measuredWires.splice(0);
      measuredPieces.splice(0);
      taskSources.splice(0);
    },
    restore,
  };
}
