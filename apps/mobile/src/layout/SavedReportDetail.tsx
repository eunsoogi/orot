import { generatedMaterialTitles } from '../i18n/generatedMaterialTitles';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PageHeading } from './PageHeading';
import { pageHeadingStyles } from './pageHeadingPresentation';
import {
  focusedContentColumn,
  reportReadingLayout,
} from './reportReadingLayout';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { appSpacing } from './appSpacing';

/** The route owns Back, scroll and authorization. Only its admitted body and
 * actions enter this column, so reading a saved copy never creates a session. */
export function SavedReportDetail({
  testID,
  kind,
  title,
  focusKey,
  leading,
  metadata,
  children,
  interactive = true,
  hidden = false,
  registeredRouteHeading = false,
}: {
  readonly testID: string;
  readonly focusKey?: string;
  readonly leading?: ReactNode;
  readonly metadata: ReactNode;
  readonly children: ReactNode;
  readonly interactive?: boolean;
  readonly hidden?: boolean;
  /** Only a full, active route can donate its heading; embedded and modal readers never do. */
  readonly registeredRouteHeading?: boolean;
} & (
  | {
      readonly kind: keyof typeof generatedMaterialTitles;
      readonly title?: never;
    }
  | { readonly kind?: never; readonly title: string }
)) {
  const active = !hidden && interactive;
  const summary = kind === 'health_summary';
  const heading = (
    <PageHeading
      testID={testID + '-title'}
      accessibilityFocusKey={active ? focusKey : undefined}
    >
      {kind ? generatedMaterialTitles[kind] : title}
    </PageHeading>
  );
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    enabled: registeredRouteHeading && active && !leading,
    gap: appSpacing.compact,
    maxWidth: focusedContentColumn.maxWidth,
    insets: summary ? styles.summaryHeading : undefined,
  });
  return (
    <View
      testID={testID}
      style={[
        reportReadingLayout.column,
        reportReadingLayout.sections,
        summary ? styles.healthSummary : styles.reader,
        hosted && (summary ? styles.hostedSummaryBody : styles.hostedBody),
        hidden && styles.hidden,
      ]}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      pointerEvents={active ? 'auto' : 'none'}
    >
      {leading}
      <View style={styles.header}>
        {hosted ? null : heading}
        {metadata}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  healthSummary: { gap: appSpacing.sm, paddingVertical: appSpacing.sm },
  // Keep the unhosted and embedded report contract intact. Only the explicit
  // full-screen owner has moved its original top gutter into the title slot.
  hostedSummaryBody: { paddingVertical: 0, paddingBottom: appSpacing.sm },
  summaryHeading: {
    paddingTop: appSpacing.sm,
    paddingHorizontal: pageHeadingStyles.inset.paddingHorizontal,
  },
  hostedBody: { paddingTop: 0 },
  reader: {
    paddingTop: pageHeadingStyles.inset.paddingTop,
    paddingBottom: appSpacing.bottom,
  },
  header: { gap: appSpacing.compact },
});
