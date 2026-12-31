import type { LanguageModelRequest } from '@orot/model-runtime';
import { createMeasuredSleepTransport } from '../testSupport/appleConversationTurns/appleSizingProbe';
import { spawnAppleTurnHost } from '../testSupport/appleConversationTurns/appleTurnTransport';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);

test('record exact application requests before and after a synthetic two-week sleep read', async () => {
  const { env } = require('node:process') as {
    env: Readonly<Record<string, string | undefined>>;
  };
  const host = env.OROT_CONVERSATION_TOKEN_COUNT_HOST
    ? spawnAppleTurnHost(env.OROT_CONVERSATION_TOKEN_COUNT_HOST)
    : undefined;
  const probe = createMeasuredSleepTransport(host);
  const { payloads, measuredWires, plannerCounts, summaryText } = probe;
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    const { nativeLikeTokens } =
      require('../../providers/apple/testSupport/nativeLikeTokenCounter') as typeof import('../../providers/apple/testSupport/nativeLikeTokenCounter');
    await withSyntheticHealthDatabase(30, async database => {
      let fiveTurnFinal: LanguageModelRequest | undefined;
      for (const scenario of APPLE_TURN_SCENARIOS.filter(
        s => s.id === 'health-lookup' || s.id === 'follow-up-6',
      )) {
        probe.reset(8192);
        // Shared meter intentionally reuses unchanged declarations across turns.
        const outcome = await runAppleTurn(
          await appleTurnServices(database),
          scenario,
          1,
        );
        const actual = payloads
          .filter(p => p.nativeResponseSchema)
          .map(p => ({
            result: p.nativeToolResults.length,
            toolCount: p.nativeTools.length,
            syntheticCount: [
              p.nativeToolInstructions ?? p.instructions,
              p.prompt,
              p.nativeTools.length ? JSON.stringify(p.nativeTools) : '',
              p.nativeResponseSchema
                ? JSON.stringify(p.nativeResponseSchema)
                : '',
            ].reduce((n, t) => n + nativeLikeTokens(t), 0),
            promptChars: p.prompt.length,
            resultChars: JSON.stringify(p.nativeToolResults).length,
            sleepFields: p.prompt.includes('sleep'),
          }));
        console.log(
          JSON.stringify({
            scenario: scenario.id,
            status: outcome.status,
            actual,
            measuredWires,
            ...(host
              ? {
                  nativePieceCounts: probe.measuredPieces,
                  hostGeneration: 'none',
                }
              : {}),
          }),
        );
        if (host) {
          expect(actual).toHaveLength(2);
          expect(actual[1]?.result).toBe(1);
          continue;
        }
        expect(measuredWires[0]).toBeLessThanOrEqual(8192);
        expect(outcome.status).toBe('answer');
        expect(probe.read).toBe(true);
        expect(actual.some(p => p.result > 0)).toBe(true);
        expect(actual).toHaveLength(2);
        expect(actual[1]?.toolCount).toBe(0);
        expect(measuredWires[1]).toBeLessThan(8192);
        expect(plannerCounts.flat().some(piece => piece.kind === 'tools')).toBe(
          true,
        );
        // Every synthetic calendar day in the requested 14-day read reaches
        // the actual serialized answer, not just the compact callback receipt.
        const finalPrompt = payloads.filter(p => p.nativeResponseSchema)[1]!
          .prompt;
        for (let day = 6; day < 20; day++)
          expect(finalPrompt).toContain(
            `2026-11-${String(day).padStart(2, '0')}`,
          );
        if (scenario.id === 'follow-up-6') fiveTurnFinal = probe.taskSources[1];
      }
      if (host) return;
      expect(probe.summaryCalls).toBe(0);

      const roomy = APPLE_TURN_SCENARIOS.find(s => s.id === 'follow-up-6')!;
      probe.reset(131072);
      expect(
        (await runAppleTurn(await appleTurnServices(database), roomy, 2))
          .status,
      ).toBe('answer');
      expect(probe.summaryCalls).toBe(0);
      const largeFinal = probe.taskSources[1]!;
      expect(largeFinal.tools?.length).toBeGreaterThan(0);
      expect(fiveTurnFinal?.tools).toBeUndefined();
      // The only change is the size-final instruction and declaration removal.
      // The exact five earlier exchanges, schema, and complete evidence/receipt
      // messages are unchanged by a small selected window.
      expect(fiveTurnFinal?.messages.slice(0, -1)).toEqual(largeFinal.messages);
      expect(fiveTurnFinal?.responseFormat).toEqual(largeFinal.responseFormat);
      expect(fiveTurnFinal?.maxOutputTokens).toEqual(
        largeFinal.maxOutputTokens,
      );

      probe.reset(8192, true);
      const refused = await runAppleTurn(
        await appleTurnServices(database),
        roomy,
        3,
      );
      expect(refused.status).toBe('failure:provider_context_limit');
      expect(probe.taskSources).toHaveLength(2);
      expect(probe.taskSources[1]?.tools).toBeUndefined();
      expect(probe.taskSources[1]?.messages.slice(0, -1)).toEqual(
        largeFinal.messages,
      );

      // A different declared window with the same synthetic tokenizer. In
      // this case the exact latest four fit with answer room, so the real
      // history owner must send a summary of the long first exchange.
      const compactServices = await appleTurnServices(database);
      const example = APPLE_TURN_SCENARIOS.find(s => s.id === 'follow-up-6')!;
      const longQuestion = '오래된 합성 질의: ' + '합성'.repeat(1200);
      const compactScenario = {
        ...example,
        id: 'long-prefix-compaction',
        history: [
          { role: 'user' as const, content: longQuestion },
          ...example.history.slice(1),
        ],
      };
      probe.reset(9500);
      const compactOutcome = await runAppleTurn(
        compactServices,
        compactScenario,
        1,
      );
      const taskWires = payloads.filter(p => p.nativeResponseSchema);
      console.log(
        JSON.stringify({
          scenario: compactScenario.id,
          status: compactOutcome.status,
          measuredWires,
          summaryCalls: probe.summaryCalls,
          actualTools: taskWires.map(p => p.nativeTools.length),
        }),
      );
      expect(compactOutcome.status).toBe('answer');
      expect(probe.summaryCalls).toBe(1);
      expect(taskWires[0]?.prompt).toContain(summaryText);
      expect(taskWires[0]?.prompt).not.toContain(longQuestion);
      for (const turn of example.history.slice(2))
        expect(taskWires[0]?.prompt).toContain(turn.content);
      expect(taskWires.at(-1)?.nativeToolResults).toHaveLength(1);
      expect(taskWires.at(-1)?.prompt).toContain(summaryText);

      // Calibrate a selected window whose first full request fits with the
      // answer room, but the actual checked read expands the next request.
      // The newly measured summary of the long first exchange must then make
      // the post-read request fit *with* the original offered declarations.
      probe.reset(131072);
      expect(
        (
          await runAppleTurn(
            await appleTurnServices(database),
            compactScenario,
            2,
          )
        ).status,
      ).toBe('answer');
      const originalFirst = probe.taskSources[0]!;
      const originalPostRead = probe.taskSources[1]!;
      const afterReadWindow = measuredWires[0]! + 1280 + 100;
      expect(measuredWires[1]!).toBeGreaterThan(afterReadWindow - 1280);

      probe.reset(afterReadWindow);
      expect(
        (
          await runAppleTurn(
            await appleTurnServices(database),
            compactScenario,
            3,
          )
        ).status,
      ).toBe('answer');
      expect(probe.taskSources[0]).toEqual(originalFirst);
      expect(probe.summaryCalls).toBe(2);
      expect(probe.taskSources[1]?.tools).toEqual(originalPostRead.tools);
      expect(measuredWires[1]!).toBeLessThanOrEqual(afterReadWindow - 1280);
      const postReadWire = payloads.filter(p => p.nativeResponseSchema)[1]!;
      expect(postReadWire.prompt).toContain(summaryText);
      expect(postReadWire.prompt).not.toContain(longQuestion);
      expect(postReadWire.prompt).not.toContain('priorDialogueOmitted":true');
      for (const turn of example.history.slice(2))
        expect(postReadWire.prompt).toContain(turn.content);
      for (let day = 6; day < 20; day++)
        expect(postReadWire.prompt).toContain(
          `2026-11-${String(day).padStart(2, '0')}`,
        );
      expect(
        probe.taskSources[1]?.messages.filter(
          message => message.role === 'tool',
        ),
      ).toEqual(
        originalPostRead.messages.filter(message => message.role === 'tool'),
      );
    });
  } finally {
    probe.restore();
    if (host) {
      expect(await host.drain()).toEqual([]);
      await host.close();
    }
  }
});
