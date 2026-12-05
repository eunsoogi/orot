import { render, screen } from '@testing-library/react-native';
import { ConversationReportText } from '../ConversationReportText';
import { reportA2UISurfaceTestID } from '../ReportA2UISection';
import { reportA2UISectionRoot } from '../reportA2UISurface';
import type { ConversationA2UINode } from '../conversationA2UI';

function components(node: ConversationA2UINode): string[] {
  return [
    node.component,
    ...('children' in node ? node.children.flatMap(components) : []),
  ];
}

describe('result section surface builder', () => {
  test('frames the key point as a card and uses only the section text', () => {
    const root = reportA2UISectionRoot({
      paragraphs: ['합성 핵심'],
      emphasis: true,
    })!;
    expect(root.component).toBe('Card');
    expect(components(root)).toEqual(['Card', 'Column', 'Text']);
  });

  test('adds an evidence row only when the caller supplies evidence', () => {
    const plain = reportA2UISectionRoot({ paragraphs: ['합성'] })!;
    expect(components(plain)).not.toContain('Row');
    expect(components(plain)).not.toContain('Icon');
    const evidenced = reportA2UISectionRoot({
      paragraphs: ['합성'],
      notes: ['합성 메모'],
      evidence: '합성 근거 1개',
    })!;
    expect(components(evidenced)).toEqual([
      'Column',
      'Text',
      'List',
      'Text',
      'Row',
      'Icon',
      'Text',
    ]);
  });

  test('an empty or oversized section has no surface', () => {
    expect(reportA2UISectionRoot({ paragraphs: [] })).toBeUndefined();
    expect(reportA2UISectionRoot({ paragraphs: ['  '] })).toBeUndefined();
    expect(
      reportA2UISectionRoot({ paragraphs: ['가'.repeat(2_049)] }),
    ).toBeUndefined();
  });

  test('long sections stay within the column bound', () => {
    const paragraphs = Array.from({ length: 20 }, (_, i) => `합성 ${i}`);
    const root = reportA2UISectionRoot({ paragraphs })!;
    expect(components(root).filter(name => name === 'Text')).toHaveLength(20);
  });
});

test('an invalid surface falls back to the stored text, not a success surface', async () => {
  const long = '가'.repeat(2_049);
  await render(
    <ConversationReportText
      report={{
        title: '합성',
        sections: [{ title: '합성 구간', content: long }],
      }}
    />,
  );
  expect(screen.queryAllByTestId(reportA2UISurfaceTestID)).toHaveLength(0);
  expect(screen.getByText(long)).toBeVisible();
});
