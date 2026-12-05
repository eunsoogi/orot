import { memo, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import { ConversationA2UISurface } from './ConversationA2UISurface';
import type { ConversationA2UINode } from './conversationA2UI';
import {
  reportA2UISectionRoot,
  type ReportA2UISection as Section,
} from './reportA2UISurface';

/** The test ID of every successful result-section surface. */
export const reportA2UISurfaceTestID = 'report-a2ui-surface';

/**
 * Present one successful result section through the read-only A2UI renderer.
 * Headings, source links, permissions and navigation stay with the caller as
 * native app controls. `fallback` renders only when the surface is invalid or
 * unsupported; an empty section renders nothing.
 */
export function ReportA2UISection({
  section,
  fallback,
  testID,
}: {
  readonly section: Section;
  readonly fallback: ReactNode;
  readonly testID?: string;
}) {
  const { paragraphs, notes, evidence, emphasis } = section;
  const root = useMemo(
    () => reportA2UISectionRoot({ paragraphs, notes, evidence, emphasis }),
    // Arrays are compared by content so a re-render keeps the same surface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [paragraphs.join('\u0000'), notes?.join('\u0000'), evidence, emphasis],
  );
  if (!root)
    return paragraphs.some(text => text.trim()) ? <>{fallback}</> : null;
  return <ReportSurface root={root} testID={testID} />;
}

/** The root is stable while the section text is unchanged, so a parent update
 * (new source or retry callbacks) does not re-render the stored prose. */
const ReportSurface = memo(function RenderReportSurface({
  root,
  testID,
}: {
  readonly root: ConversationA2UINode;
  readonly testID?: string;
}) {
  return (
    <View testID={testID}>
      <ConversationA2UISurface root={root} testID={reportA2UISurfaceTestID} />
    </View>
  );
});
