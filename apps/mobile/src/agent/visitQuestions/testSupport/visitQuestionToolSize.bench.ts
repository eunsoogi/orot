/**
 * Native token sizes of Visit Questions requests with the shared tools (#3943),
 * on the on-device model through the #3922 host. Synthetic data only.
 *
 *   OROT_APPLE_TURN_HOST=<built host> npx jest --runInBand \
 *     --testMatch '**\/visitQuestionToolSize.bench.ts'
 */
import type {
  ContextTokenPiece,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import { spawnAppleTurnHost } from '../../../ragConversation/testSupport/appleConversationTurns/appleTurnTransport';
import { createVisitConversationTool } from '../conversationEvidenceTool';
import { createVisitHealthContext } from '../healthContext';
import { runVisitQuestionWorkflow } from '../workflow';
import { passiveVisitGeneratedTools } from './passiveVisitGeneratedFixture';
import { preparedContext, selectedOption } from './workflowFixtures';

declare const process: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(chunk: string): void };
};

const RESPONSE_RESERVE = 1024;
const FRAMING_RESERVE = 256;
const ROUNDS = 3;

async function captureRequest(
  windowTokens: number,
  mode: 'base' | 'generated' | 'generated+conversation',
  countTokens?: (
    pieces: readonly ContextTokenPiece[],
  ) => Promise<readonly number[]>,
) {
  const requests: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    id: 'apple-foundation-models',
    kind: 'language-model',
    displayName: 'Synthetic capture',
    capabilities: {
      ...APPLE_PROVIDER_CAPABILITIES,
      streaming: false,
      contextWindowTokens: windowTokens,
    },
    ...(countTokens
      ? {
          contextTokenCounter: {
            requestPieces: appleRequestPieces,
            countPieces: countTokens,
          },
        }
      : {}),
    async generate(request) {
      requests.push(request);
      throw new Error('Captured.');
    },
  };
  const base = preparedContext();
  const health = createVisitHealthContext(async () => {
    throw new Error('Size run does not read.');
  }, new Map()).tool;
  const generatedTools =
    mode === 'base'
      ? []
      : [
          ...passiveVisitGeneratedTools(),
          ...(mode === 'generated+conversation'
            ? [
                createVisitConversationTool({
                  photos: [],
                  timeZone: 'Asia/Seoul',
                  now: () => '2026-10-07T04:00:00.000Z',
                  metadata: new Map(),
                  notice: () => {},
                }),
              ]
            : []),
        ];
  const { selection, option } = selectedOption(provider, 'on-device');
  const outcome = await runVisitQuestionWorkflow({
    prepared: { ...base, healthContextTool: health },
    generatedTools,
    selection,
    providerOptions: [
      {
        ...option,
        contextWindowTokens: windowTokens,
        ...(countTokens ? { nativeContextAdmission: true as const } : {}),
      },
    ],
  }).catch(error => ({ status: 'threw', error: String(error) }));
  return { request: requests[0], outcome };
}

const host = process.env.OROT_APPLE_TURN_HOST;
const run = host ? it : it.skip;

async function measureMode(
  transport: ReturnType<typeof spawnAppleTurnHost>,
  windowTokens: number,
  mode: 'base' | 'generated' | 'generated+conversation',
) {
  const estimate = await captureRequest(windowTokens, mode);
  const native = await captureRequest(windowTokens, mode, p =>
    transport.countTokens(p),
  );
  if (!native.request) {
    return {
      windowTokens,
      mode,
      estimateDispatched: Boolean(estimate.request),
      estimateOutcome: estimate.outcome.status,
      nativeDispatched: false,
      nativeOutcome: native.outcome.status,
    };
  }
  const pieces = appleRequestPieces(native.request);
  const rounds = await Promise.all(
    Array.from({ length: ROUNDS }, () => transport.countTokens(pieces)),
  );
  const total = rounds[0]!.reduce((acc, value) => acc + value, 0);
  const byKind: Record<string, number[]> = {};
  pieces.forEach((piece, i) => {
    byKind[piece.kind] = rounds.map(r => r[i]!);
  });
  return {
    windowTokens,
    mode,
    estimateDispatched: Boolean(estimate.request),
    estimateOutcome: estimate.outcome.status,
    nativeDispatched: true,
    tools: native.request.tools?.map(tool => tool.name) ?? [],
    byKind,
    total,
    leftIn4096: 4096 - RESPONSE_RESERVE - FRAMING_RESERVE - total,
    leftIn8192: 8192 - RESPONSE_RESERVE - FRAMING_RESERVE - total,
  };
}

run(
  'reports Visit Questions request sizes on the on-device model',
  async () => {
    const transport = spawnAppleTurnHost(host!);
    try {
      const rows = [];
      for (const windowTokens of [4096, 8192] as const) {
        for (const mode of [
          'base',
          'generated',
          'generated+conversation',
        ] as const) {
          rows.push(await measureMode(transport, windowTokens, mode));
        }
      }
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } finally {
      await transport.close();
    }
  },
  600_000,
);
