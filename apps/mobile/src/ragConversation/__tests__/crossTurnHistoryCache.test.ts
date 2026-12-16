import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import {
  periodLookupWorkflow,
  proposal,
  relative,
} from '../testSupport/periodLookupWorkflow';

// Synthetic Claude transport only: no key, account or live model is used.
// Turn N, its lookup continuation, then turn N+1 go through the real request
// writer and the real Messages wire (streamed and non-streamed bodies).
const exchanges = [
  ['지난주 수면은 어땠나요?', '지난주에는 평균 7시간 잤어요.'],
  ['그 전 주는요?', '그 전 주에는 평균 6시간 잤어요.'],
  ['최근 2주 수면 기록을 일별로 알려 주세요.', '2주 기록을 일별로 정리했어요.'],
] as const;
const questions = [exchanges[2][0], '그중 가장 짧게 잔 날은 언제인가요?'];

/** The app context after `count` committed exchanges: each question is stored
 * once in history and its answer in priorDialogue. */
function context(count: number) {
  const done = exchanges.slice(0, count);
  return {
    history: done.flatMap(([question]) => [
      { role: 'user', content: question },
      { role: 'assistant', content: '' },
    ]),
    priorDialogue: done.map(([question, answer]) => ({ question, answer })),
  };
}

async function turn(count: number, request: string) {
  const f = periodLookupWorkflow('Claude', [proposal(relative)], request);
  const result = await runMultiAgentWorkflow({
    ...f.run,
    context: context(count),
  });
  expect(result).toMatchObject({ status: 'result' });
  // Wires are parsed request bodies; stringifying restores the sent bytes.
  return (f.wires() as Record<string, unknown>[]).map(wire => ({
    streamed: wire.stream === true,
    body: JSON.stringify(wire),
  }));
}

// A breakpoint is a request parameter, not cached content: Claude matches the
// prefix of tools, system and message content. Compare bodies with every
// marker property removed, and place each marker at the end of its block in
// those coordinates.
const property = ',"cache_control":{"type":"ephemeral"}';
function cacheView(body: string) {
  const parts = body.split(property);
  const marks: number[] = [];
  let at = 0;
  for (const part of parts.slice(0, -1)) marks.push((at += part.length));
  return { plain: parts.join(''), marks };
}

describe('Claude history cache across turns', () => {
  it('turn N+1 repeats turn N content up to its history breakpoint, which stays marked', async () => {
    const turnN = await turn(2, questions[0]!);
    const turnNext = await turn(3, questions[1]!);
    const all = [...turnN, ...turnNext];
    // Both the streamed and the non-streamed body are exercised.
    expect(all.some(wire => wire.streamed)).toBe(true);
    expect(all.some(wire => !wire.streamed)).toBe(true);
    for (const wire of all)
      expect(cacheView(wire.body).marks.length).toBeLessThanOrEqual(4);

    const [first, continuation] = turnN.map(wire => cacheView(wire.body));
    const [next] = turnNext.map(wire => cacheView(wire.body));
    // tools + system, then the last two history blocks.
    expect(first!.marks).toHaveLength(3);
    expect(next!.marks).toHaveLength(3);
    // Turn N's last marker closes its history. The continuation in the same
    // turn and the first request of turn N+1 repeat that content exactly.
    const historyEnd = first!.marks[2]!;
    const prefix = first!.plain.slice(0, historyEnd);
    expect(continuation!.plain.startsWith(prefix)).toBe(true);
    expect(continuation!.marks).toContain(historyEnd);
    expect(next!.plain.startsWith(prefix)).toBe(true);
    // In turn N+1 the same boundary is still marked, now as the
    // second-to-last history block, and the latest exchange is marked after it.
    expect(next!.marks[0]).toBe(first!.marks[0]);
    expect(next!.marks[1]).toBe(historyEnd);
    expect(next!.plain.slice(historyEnd, next!.marks[2])).toContain(
      exchanges[2][1],
    );
    // The current question is only after the last marker.
    for (const [view, question] of [
      [first!, questions[0]!],
      [next!, questions[1]!],
    ] as const) {
      const last = view.marks.at(-1)!;
      expect(view.plain.slice(last)).toContain(`"question\\":\\"${question}`);
      expect(view.plain.slice(0, last)).not.toContain(
        `"question\\":\\"${question}`,
      );
    }
  });
});
