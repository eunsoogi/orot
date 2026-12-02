import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { appColors } from './appColors';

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
      <AppText style={styles.badge}>{badge}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  badge: {
    backgroundColor: appColors.background,
    borderRadius: 99,
    color: appColors.secondary,
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
});
