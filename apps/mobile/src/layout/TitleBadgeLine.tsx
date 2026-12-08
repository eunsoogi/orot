import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { appColors } from './appColors';
import { appSpacing } from './appSpacing';
import { appRadii } from './appRadii';
import { appFontSizes } from './appTypography';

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
    gap: appSpacing.tight,
  },
  badge: {
    backgroundColor: appColors.background,
    borderRadius: appRadii.full,
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
  },
});
