import { generatedMaterialTitles } from '../i18n/generatedMaterialTitles';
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
  kind,
  title,
  focusKey,
  leading,
  metadata,
  children,
  interactive = true,
  hidden = false,
}: {
  readonly testID: string;
  readonly focusKey?: string;
  readonly leading?: ReactNode;
  readonly metadata: ReactNode;
  readonly children: ReactNode;
  readonly interactive?: boolean;
  readonly hidden?: boolean;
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
      restTop={summary ? appSpacing.sm : undefined}
      accessibilityFocusKey={active ? focusKey : undefined}
    >
      {kind ? generatedMaterialTitles[kind] : title}
    </PageHeading>
  );
  return (
    <View
      testID={testID}
      style={[
        reportReadingLayout.column,
        reportReadingLayout.sections,
        summary ? styles.healthSummary : styles.reader,
        hidden && styles.hidden,
      ]}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      pointerEvents={active ? 'auto' : 'none'}
    >
      {leading}
      <View style={styles.header}>
        {heading}
        {metadata}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  healthSummary: { gap: appSpacing.sm, paddingVertical: appSpacing.sm },
  reader: {
    paddingTop: pageHeadingStyles.inset.paddingTop,
    paddingBottom: appSpacing.bottom,
  },
  header: { gap: appSpacing.compact },
});
