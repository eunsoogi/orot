/**
 * Native token sizes of Daily Summary requests with the shared tools (#3942),
 * on the on-device model through the #3922 host. Synthetic data only.
 *
 *   OROT_APPLE_TURN_HOST=<built host> npx jest --runInBand \
 *     --testMatch '**\/dailyReportToolSize.bench.ts'
 */
import type { LanguageModelRequest } from '@orot/model-runtime';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import { spawnAppleTurnHost } from '../../../ragConversation/testSupport/appleConversationTurns/appleTurnTransport';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { offerDailyReportTools } from '../dailyReportToolOffer';

declare const process: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(chunk: string): void };
};

const RESERVE = 1024 + 256;

function sampleDailyRequest(hasLinks: boolean): LanguageModelRequest {
  const { definitions } = offerDailyReportTools({
    toolCalling: true,
    onDevice: true,
    remoteProcessing: false,
    hasLinks,
    boundScope: '2035-01-01@UTC',
    nativeToolIntegerMinimum: true,
  });
  return buildDailyReportModelRequest({
    allowAnalysis: true,
    selected: { provider: { capabilities: { structuredOutput: true } } },
    reportContext: {
      localDate: '2035-01-01',
      timeZone: 'UTC',
      generationCutoff: '2035-01-01T12:00:00Z',
    },
    facts: [
      {
        text: '{"concept":"heart_rate","unit":"count/min","sampleCount":1,"lastValue":72}',
        role: 'evidence',
      },
      { text: 'Synthetic morning headache (severity 2).', role: 'evidence' },
    ],
    tools: definitions,
  });
}

const host = process.env.OROT_APPLE_TURN_HOST;
(host ? it : it.skip)(
  'reports Daily Summary request sizes on the on-device model',
  async () => {
    const transport = spawnAppleTurnHost(host!);
    try {
      const rows = [];
      for (const mode of ['base', 'with-links'] as const) {
        const request = sampleDailyRequest(mode === 'with-links');
        const pieces = appleRequestPieces(request);
        const counts = await Promise.all([
          transport.countTokens(pieces),
          transport.countTokens(pieces),
          transport.countTokens(pieces),
        ]);
        const total = counts[0]!.reduce((sum, n) => sum + n, 0);
        const byKind = Object.fromEntries(
          pieces.map((piece, idx) => [piece.kind, counts.map(c => c[idx]!)]),
        );
        rows.push({
          mode,
          tools: request.tools?.map(tool => tool.name) ?? [],
          byKind,
          total,
          leftIn4096: 4096 - RESERVE - total,
          leftIn8192: 8192 - RESERVE - total,
        });
      }
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } finally {
      await transport.close();
    }
  },
  600_000,
);
