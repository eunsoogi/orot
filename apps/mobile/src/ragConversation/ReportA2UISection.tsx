import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ConversationA2UISurface } from './ConversationA2UISurface';
import { ConversationReportSection } from './ConversationReportSection';
import { ConversationA2UIReportHeader } from './conversationA2UIReportHeader';
import type { ConversationA2UINode } from './conversationA2UI';
import {
  reportA2UIBodyId,
  reportA2UISectionRoot,
  reportA2UITitleId,
  type ReportA2UISection as Section,
} from './reportA2UISurface';

/** The test ID of every successful result-section surface. */
export const reportA2UISurfaceTestID = 'report-a2ui-surface';

/**
 * Present one successful result section through the read-only A2UI renderer.
 * The key-point section carries its heading inside its card; other headings
 * stay native headers. Source links, permissions and navigation (`tail`) stay
 * native app controls after the surface. `fallback` renders only when the
 * surface is invalid or unsupported; an empty section renders nothing.
 */
export function ReportA2UISection({
  section,
  fallback,
  tail,
  testID,
  selectable = false,
  success = true,
}: {
  readonly section: Section;
  readonly fallback: ReactNode;
  readonly tail?: ReactNode;
  /** The section's existing body test ID, kept on its first stored text. */
  readonly testID?: string;
  /** Keep stored prose selectable where the screen already allowed copying. */
  readonly selectable?: boolean;
  /** False for a result that is not a confirmed success, such as an unsaved
   * summary: it keeps its plain text and never shows a success surface. */
  readonly success?: boolean;
}) {
  const { title, paragraphs, notes, list, evidence, emphasis } = section;
  // Arrays are keyed by content so a parent re-render keeps the same surface.
  const paragraphKey = JSON.stringify(paragraphs);
  const notesKey = notes && JSON.stringify(notes);
  const root = useMemo(
    () =>
      success &&
      reportA2UISectionRoot({
        title,
        paragraphs: JSON.parse(paragraphKey) as string[],
        notes: notesKey ? (JSON.parse(notesKey) as string[]) : undefined,
        list,
        evidence,
        emphasis,
      }),
    [success, title, paragraphKey, notesKey, list, evidence, emphasis],
  );
  if (!root && !paragraphs.some(text => text.trim())) return null;
  const body = root ? (
    <ReportSurface root={root} testID={testID} selectable={selectable} />
  ) : (
    fallback
  );
  // A key card already shows its heading inside the surface.
  if (title === undefined || (root && emphasis))
    return tail ? (
      <View style={styles.section}>
        {body}
        {tail}
      </View>
    ) : (
      body
    );
  return (
    <ConversationReportSection title={title}>
      {body}
      {tail}
    </ConversationReportSection>
  );
}

function hasNode(node: ConversationA2UINode, id: string): boolean {
  return (
    node.id === id ||
    ('children' in node && node.children.some(child => hasNode(child, id)))
  );
}

/** The root is stable while the section text is unchanged, so a parent update
 * (new source or retry callbacks) does not re-render the stored prose. */
const ReportSurface = memo(function RenderReportSurface({
  root,
  testID,
  selectable,
}: {
  readonly root: ConversationA2UINode;
  readonly testID?: string;
  readonly selectable: boolean;
}) {
  // The body test ID stays on the first stored text, as before the surface;
  // a section that opens with a list keeps it on the surface instead.
  const onText = testID !== undefined && hasNode(root, reportA2UIBodyId);
  const options = useMemo(
    () => ({
      headerId: reportA2UITitleId,
      selectable,
      ...(onText ? { testIDs: { [reportA2UIBodyId]: testID } } : {}),
    }),
    [onText, selectable, testID],
  );
  return (
    <View testID={onText ? undefined : testID}>
      <ConversationA2UIReportHeader.Provider value={options}>
        <ConversationA2UISurface root={root} testID={reportA2UISurfaceTestID} />
      </ConversationA2UIReportHeader.Provider>
    </View>
  );
});

const styles = StyleSheet.create({ section: { gap: 6 } });
