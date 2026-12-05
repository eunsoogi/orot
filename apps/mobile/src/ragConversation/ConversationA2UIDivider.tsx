import { View } from 'react-native';
import { a2uiSurfaceStyles as styles } from './conversationA2UISurfaceStyles';

/** A decorative separator: hidden from assistive technology. A vertical
 * divider is drawn only inside a horizontal row. */
export function ConversationA2UIDivider({ vertical }: { vertical: boolean }) {
  return (
    <View
      testID="conversation-a2ui-divider"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={vertical ? styles.verticalDivider : styles.divider}
    />
  );
}
