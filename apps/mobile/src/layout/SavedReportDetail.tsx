import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PageHeading } from './PageHeading';
import { pageHeadingStyles } from './pageHeadingPresentation';
import { reportReadingLayout } from './reportReadingLayout';
import { appSpacing } from './appSpacing';

/** The route owns Back, scroll and authorization. Only its admitted body and
 * actions enter this column, so reading a saved copy never creates a session. */
export function SavedReportDetail({
  testID,
  title,
  focusKey,
  leading,
  metadata,
  children,
  interactive = true,
  hidden = false,
}: {
  readonly testID: string;
  readonly title: string;
  readonly focusKey?: string;
  readonly leading?: ReactNode;
  readonly metadata: ReactNode;
  readonly children: ReactNode;
  readonly interactive?: boolean;
  readonly hidden?: boolean;
}) {
  const active = !hidden && interactive;
  return (
    <View
      testID={testID}
      style={[
        reportReadingLayout.column,
        reportReadingLayout.sections,
        styles.reader,
        hidden && styles.hidden,
      ]}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      pointerEvents={active ? 'auto' : 'none'}
    >
      {leading}
      <View style={styles.header}>
        <PageHeading
          testID={testID + '-title'}
          accessibilityFocusKey={active ? focusKey : undefined}
        >
          {title}
        </PageHeading>
        {metadata}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  reader: {
    paddingTop: pageHeadingStyles.inset.paddingTop,
    paddingBottom: appSpacing.bottom,
  },
  header: { gap: appSpacing.compact },
});
