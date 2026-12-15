import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppPill } from './AppPill';
import { appSpacing } from './appSpacing';

/** Keep an auxiliary label beside its title while letting the pair wrap at large text sizes. */
export function TitleBadgeLine({
  children,
  badge,
}: {
  readonly children: ReactNode;
  readonly badge?: string;
}) {
  if (!badge) return <>{children}</>;
  return (
    <View style={styles.line}>
      {children}
      <AppPill label={badge} tone="neutral" />
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: appSpacing.tight,
  },
});
