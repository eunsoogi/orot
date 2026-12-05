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
  /** Body paragraphs, in their stored order and unchanged. */
  readonly paragraphs: readonly string[];
  /** Secondary stored prose such as uncertainty or missing data. */
  readonly notes?: readonly string[];
  /** A caller-localized evidence row. Omit it when there is no evidence. */
  readonly evidence?: string;
  /** The first, key-point section is framed as a card. */
  readonly emphasis?: boolean;
}

/** A fixed, app-local surface stamp: it never names a conversation or message,
 * so a report surface cannot collide with or replay a live model surface. */
export const reportA2UISurfaceId = 'orot:report:section';

const maxColumnChildren = 16;

/** Build the read-only createSurface frame for one result section. */
export function reportA2UISectionFrame(section: ReportA2UISection): string {
  const components: Record<string, unknown>[] = [];
  let next = 0;
  const add = (node: Record<string, unknown>) => {
    const nodeId = `n${next++}`;
    components.push({ id: nodeId, ...node });
    return nodeId;
  };
  const body = section.paragraphs.map(text =>
    add({ component: 'Text', variant: 'body', text }),
  );
  const notes = section.notes?.length
    ? [
        add({
          component: 'List',
          children: section.notes.map(text =>
            add({ component: 'Text', variant: 'caption', text }),
          ),
        }),
      ]
    : [];
  const evidence = section.evidence
    ? [
        add({
          component: 'Row',
          children: [
            add({ component: 'Icon', name: 'info' }),
            add({
              component: 'Text',
              variant: 'caption',
              text: section.evidence,
            }),
          ],
        }),
      ]
    : [];
  // A Column holds at most 16 children, so long sections nest in groups.
  const children = [...body, ...notes, ...evidence];
  const grouped =
    children.length > maxColumnChildren
      ? chunk(children, maxColumnChildren).map(group =>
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
 * exceeds the renderer's bounds (text, node or depth limits). Callers use their
 * existing text only for undefined; that fallback is not a success surface.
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
