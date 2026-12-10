import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

export const overviewQuestionBulletWidth = appSpacing.xs;

export function OverviewQuestionBullet({
  style,
}: {
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[styles.dot, style]}
      testID="overview-visit-question-bullet"
    />
  );
}

const styles = StyleSheet.create({
  dot: {
    flexShrink: 0,
    width: overviewQuestionBulletWidth,
    height: overviewQuestionBulletWidth,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primaryText,
  },
});
