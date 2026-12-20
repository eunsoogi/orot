import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import type { ToolCall } from '@orot/model-runtime';
import { boundedSearchFixture } from '../../../../../packages/agent-runtime/__tests__/multiAgent-standard-search-fixtures';
import { freshGuidedLookup } from '../guidedLookupTask';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import {
  periodLookupWorkflow,
  proposal,
  question,
  rejected,
  relative,
} from '../testSupport/periodLookupWorkflow';
import { discarded, lookup } from '../testSupport/streamedEvidenceFixture';

// Synthetic Claude transport only: no key, account or live model is used.
// The early stop of an ungrounded answer (#4024), the period guidance with one
// correction (#4026) and the default cache breakpoints run on one input.
type Block = { type: string; text?: string; cache_control?: unknown };
type Wire = {
  tools?: unknown[];
  system?: string | Block[];
  messages: { role: string; content: Block[] }[];
  tool_choice?: { type: string };
};
const history = [
  { role: 'user', content: '지난주 수면은 어땠나요?' },
  { role: 'assistant', content: '지난주 기록을 확인했어요.' },
];
const markers = (wire: Wire) =>
  JSON.stringify(wire).split('"cache_control"').length - 1;
const stable = (wire: Wire) =>
  JSON.stringify({ tools: wire.tools, system: wire.system });
/** Everything up to and including the last breakpoint is what a later
 * request can read from the cache. */
function cachedPrefix(wire: Wire) {
  const text = JSON.stringify(wire);
  return text.slice(0, text.lastIndexOf('"cache_control"'));
}

describe.each([
  ['without history', undefined],
  ['with history', { history }],
])('Claude period lookup %s', (_case, context) => {
  const withHistory = context !== undefined;
  const calls: ToolCall[] = [rejected, proposal(relative)];

  it('keeps the early stop, the one correction and the cache breakpoints', async () => {
    const f = periodLookupWorkflow('Claude', calls, question, true);
    expect(f.run.task.taskVersion).toBe('88-ordered-p1-prefix');
    const result = await runMultiAgentWorkflow({
      ...f.run,
      ...(context ? { context } : {}),
    });
    expect(result).toMatchObject({
      status: 'result',
      value: { answerKind: 'grounded' },
      citations: [{ evidenceId: 'evidence' }],
      checkpoint: { modelCalls: 4, toolCalls: 1 },
    });
    // Neither step is skipped: the opening stream stops, then exactly one
    // corrected two-week read runs.
    expect(f.cancelled).toEqual([0]);
    expect(f.search).toHaveBeenCalledTimes(1);
    expect(f.search.mock.calls[0]?.[0].input).toEqual({
      days: 14,
      topics: ['sleep'],
      detail: 'daily',
    });
    const wires = f.wires() as Wire[];
    expect(wires).toHaveLength(4);
    const [opening, required, correction, final] = wires as [
      Wire,
      Wire,
      Wire,
      Wire,
    ];
    expect(JSON.stringify(opening)).toContain('answerKind before answer');
    expect(JSON.stringify(opening)).toContain(
      'positive integer count and unit',
    );
    expect(JSON.stringify(correction)).toContain('Invalid lookup arguments.');
    expect(final.tool_choice).toEqual({ type: 'none' });

    // Ordered requests are marked by default; the one-time correction keeps
    // its earlier layout and has none. Never above the vendor limit of four.
    // With history: a header block and one exchange block, both marked.
    const historyMarks = withHistory ? 3 : 1;
    expect(markers(opening)).toBe(historyMarks);
    expect(markers(required)).toBe(1);
    expect(markers(correction)).toBe(0);
    expect(markers(final)).toBe(historyMarks);
    // The answering requests share one stable part. The required lookup after
    // the stop carries no answer contract, so it has its own shorter system
    // block with the same tools and its own single breakpoint.
    expect(stable(final)).toBe(stable(opening));
    expect(JSON.stringify(required.tools)).toBe(JSON.stringify(opening.tools));
    expect(JSON.stringify(required.system)).not.toContain(
      'answerKind before answer',
    );
    for (const wire of [opening, required, final])
      expect(Array.isArray(wire.system)).toBe(true);
    expect(typeof correction.system).toBe('string');
    if (withHistory) {
      for (const wire of [opening, final]) {
        const [header, marked, ...rest] = wire.messages[0]!.content;
        expect(header?.cache_control).toEqual({ type: 'ephemeral' });
        expect(header?.text).toContain('historyLayout');
        expect(marked?.cache_control).toEqual({ type: 'ephemeral' });
        expect(marked?.text).toContain('지난주 기록을 확인했어요.');
        expect(marked?.text).not.toContain(question);
        expect(rest.some(block => 'cache_control' in block)).toBe(false);
      }
    }
    // The stopped answer text is never recorded, before or after a breakpoint.
    for (const wire of wires.slice(1)) {
      expect(cachedPrefix(wire)).not.toContain(discarded);
      expect(JSON.stringify(wire)).not.toContain(discarded);
    }
    expect(JSON.stringify(result)).not.toContain(discarded);
  });
});

describe('Claude 75-prefix Conversation', () => {
  it('keeps the v75 text, the ordered layout and the default breakpoints', async () => {
    const f = periodLookupWorkflow('Claude', [lookup as ToolCall], question);
    const { options, search } = boundedSearchFixture(true);
    const workflow = { ...f.run, tools: options.tools };
    const task = freshGuidedLookup({
      ...fixture().options,
      question,
      workflow,
      authoredCurrentRequest: true,
      entryIntent: 'conversation',
      suppressA2UIPresentation: true,
    });
    expect(task.taskVersion).toBe('75-prefix');
    await runMultiAgentWorkflow({
      ...f.run,
      task,
      tools: options.tools,
      context: { history },
    });
    expect(search).toHaveBeenCalledTimes(1);
    const wires = f.wires() as Wire[];
    expect(wires).toHaveLength(2);
    const [first, last] = wires as [Wire, Wire];
    expect(last.tool_choice).toEqual({ type: 'none' });
    for (const wire of wires) {
      expect(markers(wire)).toBe(3);
      expect(stable(wire)).toBe(stable(first));
      expect(wire.messages[0]!.content[1]?.text).toContain(
        'previousConversation',
      );
    }
  });

  it('sends no breakpoint when no tool is offered', async () => {
    const f = periodLookupWorkflow('Claude', [], question);
    const workflow = { ...f.run, tools: [] };
    const task = freshGuidedLookup({
      ...fixture().options,
      question,
      workflow,
      authoredCurrentRequest: true,
      entryIntent: 'conversation',
      suppressA2UIPresentation: true,
    });
    expect(task.taskVersion).toBe('75-prefix');
    await runMultiAgentWorkflow({ ...f.run, task, tools: [] });
    expect(f.wires().length).toBeGreaterThan(0);
    for (const wire of f.wires() as Wire[]) expect(markers(wire)).toBe(0);
  });
});
