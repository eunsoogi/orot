import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { date, setup } from '../testSupport/conversationHistoryDisplayFixture';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';
import {
  evidenceSourceCount,
  evidenceSourceKey,
  withSavedSourceCount,
} from '../../ragConversation/evidenceSourceCount';
import {
  ResolveArchivedCitationContext,
  type ResolveArchivedCitation,
} from '../../ragConversation/useArchivedCitationOpen';
import { withSavedCitations } from '../savedCitationProjection';
import { reference as fixtureReference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { restoredArtifactFields } from '../../ragConversation/dailyReportSectionLayout';
/** The same stored source before rebinding, with its keys reordered. */
const alias = <T extends object>(reference: T) =>
  Object.fromEntries(Object.entries(reference).reverse()) as T;
const content = (() => {
  const template = possibilityReportTemplate();
  return [
    `# ${template.title}`,
    ...template.sections.map(
      (heading, index) => `## ${heading}\n본문 ${index}`,
    ),
  ].join('\n\n');
})();
const sourcePills = async (
  message: Parameters<typeof ConversationMessage>[0]['message'],
  resolve?: ResolveArchivedCitation,
) => {
  const onOpenSource = jest.fn();
  const view = await render(
    <ResolveArchivedCitationContext.Provider value={resolve}>
      <ConversationMessage
        message={message}
        showCitations
        onOpenSource={onOpenSource}
        onLinkError={jest.fn()}
      />
    </ResolveArchivedCitationContext.Provider>,
  );
  try {
    const strip = screen.getByTestId('rag-conversation-sources');
    const buttons = within(strip).getAllByRole('button');
    expect(new Set(buttons.map(button => button.props.testID)).size).toBe(
      buttons.length,
    );
    for (const button of buttons) await fireEvent.press(button);
    return onOpenSource.mock.calls.map(([reference]) => reference);
  } finally {
    await view.unmount();
  }
};
test('one stored source cited under two names counts once; two sources sharing a name stay two', () => {
  const source = {
    sourceKind: 'personal_record',
    sourceId: 's1',
    sourceRevision: 'r1',
    evidenceId: 'e1',
    evidenceRevision: 'r1',
    locator: { kind: 'health_context_period', title: '같은 이름' },
  };
  expect(evidenceSourceKey(alias(source))).toBe(evidenceSourceKey(source));
  expect(evidenceSourceCount([source, alias(source)])).toBe(1);
  expect(evidenceSourceCount([source, { ...source, sourceId: 's2' }])).toBe(2);
  expect(
    evidenceSourceCount([
      source,
      { ...source, locator: { ...source.locator, page: 2 } },
    ]),
  ).toBe(2);
});
test('first chat, reopened archive and bookmark count the same distinct stored sources', async () => {
  const f = await setup();
  try {
    const period = f.saved.sources[0]!;
    // Normal save path: one source cited twice under different names.
    await f.save('aliased', {
      answer: content,
      sources: [f.personal],
      citations: [f.personal.reference, alias(f.personal.reference)],
    });
    // Two different sources stay two.
    await f.save('distinct', {
      answer: content,
      sources: [f.personal, period],
      citations: [f.personal.reference, period.reference],
    });
    // Both rows are complete answers, which carry the citation fields.
    const [aliased, distinct] = (await f.display([
      'aliased',
      'distinct',
    ])) as readonly (Extract<
      NonNullable<Awaited<ReturnType<typeof f.display>>[number]>,
      { savedCitations?: unknown }
    > | null)[];
    expect(aliased?.savedCitations?.map(item => item.ordinal)).toEqual([0]);
    expect(aliased?.savedCitationSourceCount).toBe(1);
    expect(distinct?.savedCitationSourceCount).toBe(2);
    for (const [row, citations, count] of [
      [aliased, [f.personal.reference, alias(f.personal.reference)], 1],
      [distinct, [f.personal.reference, period.reference], 2],
    ] as const) {
      const committed = withSavedSourceCount({}, citations) as {
        savedCitationSourceCount?: number;
      };
      expect(committed.savedCitationSourceCount).toBe(count);
      const originals = citations.filter(
        (reference, index) =>
          citations.findIndex(
            candidate =>
              evidenceSourceKey(candidate) === evidenceSourceKey(reference),
          ) === index,
      );
      expect(
        await sourcePills({
          id: 1,
          role: 'assistant',
          content,
          citations,
          ...committed,
        }),
      ).toEqual(originals);

      // Reopening resolves the original stored ordinal, never a tool alias.
      const target = {
        sessionId: 'selected',
        sessionVersion: 0,
        turnId: count === 1 ? 'aliased' : 'distinct',
        createdAt: date,
      };
      const owner = {
        ...target,
        requestId: target.turnId,
        operationRunId: 'synthetic-operation',
      };
      const resolve = jest.fn<
        ReturnType<ResolveArchivedCitation>,
        Parameters<ResolveArchivedCitation>
      >(async (_target, ordinal) => {
        const reference = citations[ordinal];
        return reference ? { kind: 'detail', reference, owner } : undefined;
      });
      expect(
        await sourcePills(
          {
            id: 2,
            role: 'assistant',
            content,
            restoredHistory: true,
            savedHistoryDisplayOnly: true,
            savedCitations: row!.savedCitations,
            savedCitationSourceCount: row!.savedCitationSourceCount,
            archivedCitationTarget: target,
          },
          resolve,
        ),
      ).toEqual(originals);
      expect(
        resolve.mock.calls.map(([selected, ordinal]) => [selected, ordinal]),
      ).toEqual(
        originals.map(reference => [
          target,
          citations.findIndex(
            candidate =>
              evidenceSourceKey(candidate) === evidenceSourceKey(reference),
          ),
        ]),
      );
      // Bookmark: the stored references themselves.
      expect(evidenceSourceCount(citations)).toBe(count);
    }
  } finally {
    f.close();
  }
}, 30000);

test('a restored chat counts its stored citations, not the rebound e1/e2 aliases; a different locator is separate evidence', async () => {
  const source = {
    ...fixtureReference,
    sourceKind: 'personal_record' as const,
    sourceId: 's1',
    sourceRevision: 'r1',
    evidenceId: 'stored',
    evidenceRevision: 'r1',
    locator: { kind: 'health_context_period', title: '같은 원본' },
  };
  const elsewhere = { ...source, locator: { ...source.locator, page: 2 } };
  const target = {
    sessionId: 'selected',
    sessionVersion: 0,
    turnId: 'original',
    createdAt: date,
  };
  const owner = {
    ...target,
    requestId: target.turnId,
    operationRunId: 'synthetic-operation',
  };
  for (const [stored, count] of [
    [[source, alias(source)], 1],
    [[source, elsewhere], 2],
    [[source, alias(source), elsewhere], 2],
  ] as const) {
    const fields = restoredArtifactFields({ citations: stored });
    expect(fields.savedCitationSourceCount).toBe(count);
    const restored = withSavedCitations(
      {
        savedCitations: undefined as Parameters<
          typeof sourcePills
        >[0]['savedCitations'],
      },
      stored,
    );
    const resolve: ResolveArchivedCitation = async (_target, ordinal) => {
      const exact = stored[ordinal];
      return exact ? { kind: 'detail', reference: exact, owner } : undefined;
    };
    const rebound = stored.map((item, index) => ({
      ...item,
      evidenceId: `e${index + 1}`,
    }));
    expect(evidenceSourceCount(rebound)).toBe(stored.length);
    expect(
      await sourcePills(
        {
          id: 3,
          role: 'assistant',
          content,
          restoredHistory: true,
          savedHistoryDisplayOnly: true,
          archivedCitationTarget: target,
          savedCitations: restored.savedCitations,
          savedCitationSourceCount: fields.savedCitationSourceCount,
        },
        resolve,
      ),
    ).toEqual(count === 1 ? [source] : [source, elsewhere]);
  }
});
