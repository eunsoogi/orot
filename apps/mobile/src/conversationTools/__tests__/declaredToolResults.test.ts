import { runConversationMediaToolTurn } from '../../aiFeatures/integration/conversationMediaToolTurn';
import {
  mediaToolTurnFixture,
  scriptedMediaTurn,
} from '../../aiFeatures/integration/testSupport/mediaToolTurnFixture';
import {
  conversationToolDeclarations,
  type ConversationToolCopyKey,
} from '../conversationToolDeclarations';
import {
  nothingToActOnReasons,
  readOutsideConsent,
  toolWithNothingToActOn,
} from '../declaredToolResults';

const declared = Object.entries(conversationToolDeclarations) as [
  ConversationToolCopyKey,
  (typeof conversationToolDeclarations)[ConversationToolCopyKey],
][];
const affected = declared.filter(([key]) => key in nothingToActOnReasons);

/** A tool whose every handler fails the test when it runs. */
function guarded(id: string) {
  const ran = jest.fn(() => {
    throw new Error('A tool without a target must not run');
  });
  return {
    ran,
    tool: {
      id,
      description: `Synthetic ${id}`,
      inputSchema: { type: 'object' },
      parseInput: ran,
      search: ran,
      prepareAuthorizedSearch: ran,
      authorize: ran,
      execute: ran,
    },
  };
}

test('only the local stores always have something to act on', () => {
  expect(
    declared
      .filter(([key]) => !(key in nothingToActOnReasons))
      .map(([key]) => key),
  ).toEqual(['records', 'memory', 'documents', 'changes']);
  for (const [, tool] of declared)
    expect(toolWithNothingToActOn(guarded(tool.id).tool)).toEqual(
      affected.some(([, { id }]) => id === tool.id)
        ? expect.objectContaining({ id: tool.id })
        : undefined,
    );
  expect(
    toolWithNothingToActOn(guarded('undeclared-tool').tool),
  ).toBeUndefined();
});

test('the model sees the same tool, and no handler is left on it', () => {
  const { tool } = guarded(conversationToolDeclarations.answer.id);
  expect(toolWithNothingToActOn(tool)).toEqual({
    id: tool.id,
    description: tool.description,
    inputSchema: tool.inputSchema,
    result: { status: 'nothing_to_act_on', reason: 'no_answer_to_save_yet' },
  });
});

test.each(affected)(
  '%s answers its declared result with no read, write, grant or model call',
  async (key, { id }) => {
    const { tool, ran } = guarded(id);
    const f = mediaToolTurnFixture();
    const media = await f.tools({
      selected: f.selected,
      signal: new AbortController().signal,
      toolTurns: true,
    });
    if (!media) throw new Error('Expected media tools.');
    const turn = scriptedMediaTurn([
      { id: 'call', name: id, arguments: { target: 'synthetic' } },
    ]);
    const outcome = await runConversationMediaToolTurn({
      media: {
        ...media,
        tools: media.tools.filter(item => item.id !== id),
        declaredResultTools: [toolWithNothingToActOn(tool)!],
      },
      start: tools => turn.start({ tools }),
      signal: new AbortController().signal,
      isCurrent: () => true,
    });
    expect(outcome).toMatchObject({ status: 'answer', citations: [] });
    expect(turn.starts[0]!.tools.map(item => item.name)).toContain(id);
    expect(turn.continuations).toEqual([
      [
        {
          toolCallId: 'call',
          result: {
            status: 'nothing_to_act_on',
            reason: nothingToActOnReasons[key as never],
            usableTools: media.tools
              .map(item => item.id)
              .filter(item => item !== id),
          },
        },
      ],
    ]);
    expect(ran).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.source.data.readCandidates).not.toHaveBeenCalled();
    expect(turn.start).toHaveBeenCalledTimes(1);
  },
);

test('every read has an outside-consent result, and no save or search has one', () => {
  for (const [key, declaration] of declared) {
    const { tool, ran } = guarded(declaration.id);
    const listed = !['web', 'literature'].includes(key);
    expect([key, readOutsideConsent(tool)]).toEqual([
      key,
      declaration.kind === 'read' && listed
        ? {
            id: tool.id,
            description: tool.description,
            inputSchema: tool.inputSchema,
            result: { status: 'outside_consent' },
          }
        : undefined,
    ]);
    expect(ran).not.toHaveBeenCalled();
  }
});
