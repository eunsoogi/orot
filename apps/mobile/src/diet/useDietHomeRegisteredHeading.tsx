import type { ComponentProps } from 'react';
import { PageHeading } from '../layout/PageHeading';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { t } from '../i18n';
import { DietHomeHeader } from './DietHomeHeader';

/** Keep the existing Diet heading donor separate from the route's record owner. */
export function useDietHomeRegisteredHeading({
  header,
  hasDock,
  enabled,
}: {
  readonly header: ComponentProps<typeof DietHomeHeader>;
  readonly hasDock: boolean;
  readonly enabled: boolean;
}) {
  const heading = <DietHomeHeader {...header} />;
  const registeredHeading = hasDock ? (
    <PageHeading accessibilityFocusKey={header.focusKey} testID="diet-title">
      {t('diet.title')}
    </PageHeading>
  ) : (
    heading
  );
  const floating = useNavigationRegisteredRouteHeading(registeredHeading, {
    gap: 0,
    insets: pageHeadingStyles.inset,
    enabled,
  });
  return { registeredHeading, floating };
}
