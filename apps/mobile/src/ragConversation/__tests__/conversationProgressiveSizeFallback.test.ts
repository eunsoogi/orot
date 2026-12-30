import { createMeasuredSleepTransport } from '../testSupport/appleConversationTurns/appleSizingProbe';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});

const window = 17000;
const history = Array.from({ length: 22 }, (_, n) => [
  {
    role: 'user' as const,
    content: 'Synthetic earlier turn-' + n + ': ' + '가'.repeat(360),
  },
  {
    role: 'assistant' as const,
    content: 'Synthetic prior answer-' + n + ': ' + '가'.repeat(360),
  },
]).flat();

test('later progressive compaction commits only a complete fitting replacement', async () => {
  const controls: {
    summaryScale: number;
    postReadExtra: number;
    failAfterRead?: number;
  } = { summaryScale: 5, postReadExtra: 3800 };
  const probe = createMeasuredSleepTransport(undefined, controls);
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    const example = APPLE_TURN_SCENARIOS.find(s => s.id === 'follow-up-6')!;
    const scenario = { ...example, id: 'progressive-fallback', history };
    await withSyntheticHealthDatabase(30, async db => {
      for (const fails of [true, false]) {
        controls.failAfterRead = fails ? 2 : undefined;
        const index = fails ? 1 : 2;
        probe.reset(window);
        const outcome = await runAppleTurn(
          await appleTurnServices(db),
          scenario,
          index,
        );
        const wires = probe.payloads.filter(p => p.nativeResponseSchema);
        expect(outcome.status).toBe('answer');
        expect(wires).toHaveLength(2);
        expect(probe.postReadSummaries).toBeGreaterThanOrEqual(2);
        expect(wires[0]?.prompt).toContain(probe.summaryText);
        expect(wires[0]?.prompt).not.toContain(history[0]!.content);
        const initialTail = history.filter(m =>
          wires[0]?.prompt.includes(m.content),
        );
        expect(initialTail).toEqual(history.slice(-32));
        const last = wires[1]!;
        expect(last.nativeToolResults).toHaveLength(1);
        expect(last.prompt).toContain(probe.summaryText);
        expect(last.prompt).not.toContain('priorDialogueOmitted":true');
        for (const turn of history.slice(-8))
          expect(last.prompt).toContain(turn.content);
        for (let day = 6; day < 20; day++)
          expect(last.prompt).toContain(
            `2026-11-${String(day).padStart(2, '0')}`,
          );
        const { rows } = await db.execute(
          'SELECT covered_count, payload FROM conversation_prompt_checkpoints WHERE session_id=?',
          [`apple-turn-progressive-fallback-${index}-session`],
        );
        expect(rows).toHaveLength(1);
        if (fails) {
          expect(probe.postReadSummaries).toBe(2);
          expect(last.nativeTools).toEqual([]);
          expect(last.prompt).not.toContain(probe.summaryText + ' 계속.');
          expect(history.filter(m => last.prompt.includes(m.content))).toEqual(
            initialTail,
          );
          expect(rows[0]).toEqual({
            covered_count: 6,
            payload: probe.summaryText,
          });
        } else {
          expect(last.nativeTools).toEqual(wires[0]?.nativeTools);
          expect(last.prompt).toContain(probe.summaryText + ' 계속.');
          const finalTail = history.filter(m =>
            last.prompt.includes(m.content),
          );
          expect(finalTail.length).toBeLessThan(initialTail.length);
          expect(finalTail).toEqual(history.slice(-finalTail.length));
          expect(rows[0]).toEqual({
            covered_count: 22 - finalTail.length / 2,
            payload: probe.summaryText + ' 계속.',
          });
        }
        expect(probe.measuredWires[1]).toBeLessThanOrEqual(window);
      }
    });
  } finally {
    probe.restore();
  }
}, 120000);
