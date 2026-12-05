import { render, screen, within } from '@testing-library/react-native';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';
import {
  evidenceSourceCount,
  evidenceSourceKey,
  withSavedSourceCount,
} from '../../ragConversation/evidenceSourceCount';
import { restoredArtifactFields } from '../../ragConversation/dailyReportSectionLayout';

/** The same stored source under two tool names, with its keys reordered. */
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

const evidenceRow = async (
  message: Parameters<typeof ConversationMessage>[0]['message'],
) => {
  const view = await render(
    <ConversationMessage
      message={message}
      showCitations={false}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  const rows = screen
    .queryAllByTestId('conversation-a2ui-row')
    .map(row => within(row).queryByText(/근거 기록 \d+건/)?.props.children);
  await view.unmount();
  return rows.flat().join('');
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
    expect(aliased?.savedCitations).toHaveLength(2);
    expect(aliased?.savedCitationSourceCount).toBe(1);
    expect(distinct?.savedCitationSourceCount).toBe(2);
    for (const [row, citations, count] of [
      [aliased, [f.personal.reference, alias(f.personal.reference)], 1],
      [distinct, [f.personal.reference, period.reference], 2],
    ] as const) {
      // First display: the tool's live references may name one source as
      // e1 and e2; the count fixed when the answer was saved is shown.
      const live = citations.map((reference, index) => ({
        ...reference,
        evidenceId: `e${index + 1}`,
      }));
      const committed = withSavedSourceCount({}, citations) as {
        savedCitationSourceCount?: number;
      };
      expect(committed.savedCitationSourceCount).toBe(count);
      expect(
        await evidenceRow({
          id: 1,
          role: 'assistant',
          content,
          citations: live,
          ...committed,
        }),
      ).toBe(`근거 기록 ${count}건`);
      // Reopened archive: only saved ordinals and the projected count.
      expect(
        await evidenceRow({
          id: 2,
          role: 'assistant',
          content,
          restoredHistory: true,
          savedHistoryDisplayOnly: true,
          savedCitations: row!.savedCitations,
          savedCitationSourceCount: row!.savedCitationSourceCount,
        }),
      ).toBe(`근거 기록 ${count}건`);
      // Bookmark: the stored references themselves.
      expect(evidenceSourceCount(citations)).toBe(count);
    }
  } finally {
    f.close();
  }
}, 30000);

test('a restored chat counts its stored citations, not the rebound e1/e2 aliases; a different locator is separate evidence', async () => {
  const source = {
    sourceKind: 'personal_record',
    sourceId: 's1',
    sourceRevision: 'r1',
    evidenceId: 'stored',
    evidenceRevision: 'r1',
    locator: { kind: 'health_context_period', title: '같은 원본' },
  };
  const elsewhere = { ...source, locator: { ...source.locator, page: 2 } };
  for (const [stored, count] of [
    [[source, alias(source)], 1],
    [[source, elsewhere], 2],
    [[source, alias(source), elsewhere], 2],
  ] as const) {
    const fields = restoredArtifactFields({ citations: stored });
    expect(fields.savedCitationSourceCount).toBe(count);
    // The restored session rebinds every citation to its own tool alias.
    const rebound = stored.map((reference, index) => ({
      ...reference,
      evidenceId: `e${index + 1}`,
    }));
    expect(
      await evidenceRow({
        id: 3,
        role: 'assistant',
        content,
        restoredHistory: true,
        citations: rebound as unknown as NonNullable<
          Parameters<typeof evidenceRow>[0]['citations']
        >,
        savedCitationSourceCount: fields.savedCitationSourceCount,
      }),
    ).toBe(`근거 기록 ${count}건`);
  }
});
