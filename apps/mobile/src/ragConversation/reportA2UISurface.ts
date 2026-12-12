import {
  applyConversationA2UIFrame,
  conversationA2UICatalog,
  type ConversationA2UINode,
} from './conversationA2UI';

/**
 * One section of an already validated result (Daily Summary, Health Record
 * Summary or Disease Possibility). Every string comes from the result itself;
 * the builder only arranges it and never adds values, comparisons or charts.
 */
export interface ReportA2UISection {
  /** Stored section heading; shown inside the key-point card only. */
  readonly title?: string;
  /** Body paragraphs, in their stored order and unchanged. */
  readonly paragraphs: readonly string[];
  /** Stored uncertainty, missing-data or gap prose, shown as a list. */
  readonly notes?: readonly string[];
  /** The section is itself uncertainty or missing data: its paragraphs form the list. */
  readonly list?: boolean;
  /** A caller-localized count of this section's own evidence. Omit without
   * evidence. A list keeps each count as its own text, so a narrow or enlarged
   * reading surface wraps between counts instead of inside one. */
  readonly evidence?: string | readonly string[];
  /** The key-point section is framed as a card with its heading. */
  readonly emphasis?: boolean;
}

/** A fixed, app-local surface stamp: it never names a conversation or message,
 * so a report surface cannot collide with or replay a live model surface. */
export const reportA2UISurfaceId = 'orot:report:section';
/** The key card's heading node, announced as a header by the report surface. */
export const reportA2UITitleId = 'title';
/** The first stored body paragraph's node, which carries a caller's body test ID. */
export const reportA2UIBodyId = 'body';
/** The decorative lead of the uniquely owned report evidence group. */
export const reportA2UIEvidenceIconId = 'report-evidence-icon';

const maxChildren = 16;
const bullet = /^(?:[-•*]|\d+[.)])\s+\S/u;

/** Build the read-only createSurface frame for one result section. */
export function reportA2UISectionFrame(section: ReportA2UISection): string {
  const components: Record<string, unknown>[] = [];
  let next = 0;
  const add = (node: Record<string, unknown>) => {
    const nodeId = `n${next++}`;
    components.push({ id: nodeId, ...node });
    return nodeId;
  };
  const text = (value: string, variant: 'body' | 'caption') =>
    add({ component: 'Text', variant, text: value });
  // The first stored body text has a fixed id, whether it is prose or a list
  // item, so a caller can keep its existing body test ID on the text itself.
  let bodyNamed = false;
  const bodyText = (value: string) => {
    if (bodyNamed) return text(value, 'body');
    bodyNamed = true;
    components.push({
      id: reportA2UIBodyId,
      component: 'Text',
      variant: 'body',
      text: value,
    });
    return reportA2UIBodyId;
  };
  const list = (items: readonly string[], item: (value: string) => string) => {
    const lists = chunk(items, maxChildren).map(group =>
      add({ component: 'List', children: group.map(item) }),
    );
    return lists.length > 1
      ? add({ component: 'Column', children: lists })
      : lists[0]!;
  };
  const caption = (value: string) => text(value, 'caption');
  const title =
    section.emphasis && section.title?.trim() ? [reportA2UITitleId] : [];
  if (title.length)
    components.push({
      id: reportA2UITitleId,
      component: 'Text',
      variant: 'caption',
      text: section.title,
    });
  // A stored paragraph made only of item lines is shown as a list of those
  // exact lines; other paragraphs stay one unchanged text each.
  const body = section.list
    ? [list(section.paragraphs, bodyText)]
    : section.paragraphs.map(paragraph => {
        const lines = paragraph.split('\n');
        return lines.length > 1 && lines.every(line => bullet.test(line))
          ? list(lines, bodyText)
          : bodyText(paragraph);
      });
  const notes = section.notes?.length ? [list(section.notes, caption)] : [];
  const counts =
    typeof section.evidence === 'string'
      ? section.evidence
        ? [section.evidence]
        : []
      : (section.evidence?.filter(count => count.trim()) ?? []);
  if (counts.length)
    components.push({
      id: reportA2UIEvidenceIconId,
      component: 'Icon',
      name: 'info',
    });
  const evidence = counts.length
    ? [
        add({
          component: 'Row',
          children: [
            reportA2UIEvidenceIconId,
            ...counts.map(count => text(count, 'caption')),
          ],
        }),
      ]
    : [];
  // A Column holds at most 16 children, so long sections nest in groups.
  const children = [...title, ...body, ...notes, ...evidence];
  const grouped =
    children.length > maxChildren
      ? chunk(children, maxChildren).map(group =>
          add({ component: 'Column', children: group }),
        )
      : children;
  if (section.emphasis) {
    const column = add({ component: 'Column', children: grouped });
    components.push({ id: 'root', component: 'Card', child: column });
  } else
    components.push({ id: 'root', component: 'Column', children: grouped });
  return JSON.stringify({
    version: '1.0',
    createSurface: {
      surfaceId: reportA2UISurfaceId,
      catalogId: conversationA2UICatalog,
      components,
    },
  });
}

/**
 * Return the verified surface tree, or undefined when the section is empty or
 * exceeds the renderer's bounds (text, node, child or depth limits). Callers
 * use their existing text only for undefined; that fallback is not a success.
 */
export function reportA2UISectionRoot(
  section: ReportA2UISection,
): ConversationA2UINode | undefined {
  const paragraphs = section.paragraphs.filter(text => text.trim());
  if (!paragraphs.length) return undefined;
  const state = applyConversationA2UIFrame(
    null,
    reportA2UISectionFrame({
      ...section,
      paragraphs,
      notes: section.notes?.filter(text => text.trim()),
    }),
    reportA2UISurfaceId,
    true,
  );
  return state?.status === 'ready' && state.root ? state.root : undefined;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    groups.push(items.slice(index, index + size));
  return groups;
}
