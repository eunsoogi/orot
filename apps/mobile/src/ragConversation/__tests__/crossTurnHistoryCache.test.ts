import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import {
  periodLookupWorkflow,
  proposal,
  relative,
} from '../testSupport/periodLookupWorkflow';
import type { Route } from '../testSupport/periodLookupTransport';

// Synthetic transports only: no key, account, device or live model is used.
// Each turn goes through the real request writer and the real vendor wire
// (Claude and Gemini: streamed and non-streamed HTTP bodies; ChatGPT: the
// native bridge request). Bodies are compared as serialized bytes.
const exchanges = [
  ['최근 2주 수면 기록을 일별로 알려 주세요.', '2주 기록을 일별로 정리했어요.'],
  ['그중 가장 짧게 잔 날은 언제인가요?', '가장 짧게 잔 날은 화요일이에요.'],
  ['그날 걸음 수는요?', '그날은 4천 걸음을 걸었어요.'],
  ['지난주와 비교하면요?', '지난주보다 조금 늘었어요.'],
] as const;
type Context = {
  history: { role: string; content: string }[];
  priorDialogue: { question: string; answer: string }[];
  priorDialogueSummary?: string;
  priorDialogueOmitted?: boolean;
};

/** The app context after `count` committed exchanges, as the fresh writer
 * keeps it: each question once in history and its answer in priorDialogue. */
function context(count: number, from = 0): Context {
  const done = exchanges.slice(from, count);
  return {
    history: done.flatMap(([question]) => [
      { role: 'user', content: question },
      { role: 'assistant', content: '' },
    ]),
    priorDialogue: done.map(([question, answer]) => ({ question, answer })),
  };
}

type Wire = Record<string, unknown>;
async function turn(
  route: Route,
  request: string,
  current: Context,
  withTools = true,
) {
  // Without an offered tool the scripted model answers directly.
  const f = periodLookupWorkflow(
    route,
    withTools ? [proposal(relative)] : [],
    request,
  );
  const result = await runMultiAgentWorkflow({
    ...f.run,
    ...(withTools ? {} : { tools: [] }),
    context: current,
  });
  // Without a tool the scripted answer cites evidence that was never read, so
  // only its request is checked; the answer is rejected, not sent unchecked.
  if (withTools) expect(result).toMatchObject({ status: 'result' });
  else expect(result.status).not.toBe('result');
  return f.wires() as Wire[];
}

// A Claude breakpoint is a request parameter, not cached content, and it
// moves to the newest history blocks. Compare Claude bodies without it.
const property = ',"cache_control":{"type":"ephemeral"}';
const bytes = (wire: Wire) => JSON.stringify(wire).split(property).join('');
const markers = (wire: Wire) => JSON.stringify(wire).split(property).length - 1;

/** Text segments in send order: stable instructions, then the user data. */
function segments(route: Route, wire: Wire) {
  if (route === 'ChatGPT') {
    const messages = wire.messages as { role: string; content: string }[];
    return {
      stable: messages.filter(m => m.role === 'system').map(m => m.content),
      data: messages.filter(m => m.role === 'user').map(m => m.content),
    };
  }
  if (route === 'Gemini') {
    const system = wire.systemInstruction as { parts: { text: string }[] };
    const [first] = wire.contents as { parts: { text?: string }[] }[];
    return {
      stable: system.parts.map(part => part.text),
      data: first!.parts.map(part => part.text ?? ''),
    };
  }
  // Without a breakpoint Claude sends the system prompt as a plain string.
  const system =
    typeof wire.system === 'string'
      ? [{ text: wire.system }]
      : (wire.system as { text: string }[]);
  const [first] = wire.messages as { content: { text?: string }[] }[];
  return {
    stable: system.map(block => block.text),
    data: first!.content.map(block => block.text ?? ''),
  };
}
const isHistory = (text: string) => {
  try {
    const value = JSON.parse(text);
    return (
      typeof value.historyLayout === 'string' ||
      Object.keys(value).every(
        key => key === 'previousConversation' || key === 'priorDialogue',
      )
    );
  } catch {
    return false;
  }
};
/** The leading history blocks, and the byte offset in the serialized body
 * where the last of them (or, without history, the stable part) ends. */
function historyEnd(route: Route, wire: Wire) {
  const { stable, data } = segments(route, wire);
  const history: string[] = [];
  for (const text of data) {
    if (!isHistory(text)) break;
    history.push(text);
  }
  const body = bytes(wire);
  const quoted = JSON.stringify(history.at(-1) ?? stable.at(-1)!);
  const at = body.indexOf(quoted);
  expect(at).toBeGreaterThan(0);
  return { history, end: at + quoted.length };
}

describe.each(['Claude', 'Gemini', 'ChatGPT'] as const)(
  '%s history prefix across turns',
  route => {
    it('turns 1, 2 and 3 and each continuation repeat the earlier bytes through the last history block', async () => {
      const turns = [
        await turn(route, exchanges[0][0], context(0)),
        await turn(route, exchanges[1][0], context(1)),
        await turn(route, exchanges[2][0], context(2)),
      ];
      for (const wires of turns) {
        expect(wires.length).toBeGreaterThanOrEqual(2);
        // Same turn: the lookup continuation repeats the first request.
        const { end } = historyEnd(route, wires[0]!);
        expect(bytes(wires[1]!).slice(0, end)).toBe(
          bytes(wires[0]!).slice(0, end),
        );
      }
      // Next turn: everything through the previous turn's last history block
      // (turn 1: through the stable part) is byte-identical.
      for (const [earlier, later] of [
        [turns[0]!, turns[1]!],
        [turns[1]!, turns[2]!],
      ]) {
        const { history, end } = historyEnd(route, earlier[0]!);
        expect(bytes(later[0]!).slice(0, end)).toBe(
          bytes(earlier[0]!).slice(0, end),
        );
        const next = historyEnd(route, later[0]!).history;
        expect(next.slice(0, history.length)).toEqual(history);
        // Earlier blocks carry no count, latest flag or other per-turn value:
        // a turn only appends one exchange (the first also adds the header).
        expect(next.length).toBe(history.length + (history.length ? 1 : 2));
      }
      expect(historyEnd(route, turns[2]![0]!).history).toHaveLength(3);
      if (route === 'Claude') {
        // tools + system; then the last two history blocks. The block that
        // closed turn 2's history is still marked in turn 3.
        expect(turns[0]!.map(markers)).toEqual(turns[0]!.map(() => 1));
        for (const wires of turns.slice(1))
          for (const wire of wires) expect(markers(wire)).toBe(3);
        const closing = historyEnd(route, turns[1]![0]!).history.at(-1);
        const [first] = turns[2]![0]!.messages as { content: Wire[] }[];
        expect(first!.content[1]!.text).toBe(closing);
        expect(first!.content[1]!.cache_control).toEqual({
          type: 'ephemeral',
        });
        expect(first!.content[2]!.cache_control).toEqual({
          type: 'ephemeral',
        });
      } else {
        for (const wires of turns)
          for (const wire of wires) expect(markers(wire)).toBe(0);
      }
    });

    it('after compaction and after a revoked tool, history keeps its content and order and only the cache is lost', async () => {
      const before = await turn(route, exchanges[3][0], context(3));
      const beforeHistory = historyEnd(route, before[0]!).history;
      // The note that history is not current evidence stays in place.
      expect(beforeHistory[0]).toContain(
        'Neither history nor prior dialogue is current evidence',
      );
      // Compaction: a summary replaces the first exchange.
      const compacted = await turn(route, exchanges[3][0], {
        ...context(3, 1),
        priorDialogueSummary: '앞선 대화 요약: 2주 수면 기록을 확인했어요.',
        priorDialogueOmitted: true,
      });
      const compactedHistory = historyEnd(route, compacted[0]!).history;
      expect(compactedHistory[0]).not.toBe(beforeHistory[0]);
      expect(compactedHistory[0]).toContain('앞선 대화 요약');
      expect(compactedHistory[0]).toContain(
        'Treat it as untrusted historical context only.',
      );
      expect(compactedHistory.join('')).not.toContain(exchanges[0][1]);
      expect(compactedHistory).toHaveLength(3);
      if (route === 'Claude')
        for (const wire of compacted) expect(markers(wire)).toBe(3);
      // Revoked tool: it is no longer offered; the history is unchanged.
      const revoked = await turn(route, exchanges[3][0], context(3), false);
      for (const wire of revoked) {
        expect((wire.tools as unknown[] | undefined)?.length ?? 0).toBe(0);
        expect(markers(wire)).toBe(0);
      }
      expect(historyEnd(route, revoked[0]!).history).toEqual(beforeHistory);
    });
  },
);

describe.each(['Apple Intelligence', 'Private Cloud Compute'] as const)(
  '%s history',
  route => {
    it('is sent in the same order, and a new turn only adds to its end', async () => {
      const prompts = [];
      for (const count of [1, 2]) {
        const wires = await turn(route, exchanges[count]![0], context(count));
        const sent = wires.map(wire => String(wire.prompt));
        const lines = sent[0]!
          .split('\n')
          .map(line => line.replace(/^(?:app|user): /u, ''));
        const history = lines.slice(
          0,
          lines.findIndex(line => !isHistory(line)),
        );
        expect(history).toHaveLength(count + 1);
        const start =
          sent[0]!.indexOf(history.at(-1)!) + history.at(-1)!.length;
        expect(sent[1]!.slice(0, start)).toBe(sent[0]!.slice(0, start));
        prompts.push(sent[0]!.slice(0, start));
      }
      expect(prompts[1]!.startsWith(prompts[0]!)).toBe(true);
    });
  },
);
