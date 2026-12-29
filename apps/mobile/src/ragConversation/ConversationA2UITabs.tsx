import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { AppText } from '../layout/AppText';
import {
  SectionSelectionGlass,
  useSectionSelectionGlass,
} from '../layout/SectionSelectionGlass';
import type { ConversationA2UINode } from './conversationA2UI';
import { a2uiSurfaceStyles as styles } from './conversationA2UISurfaceStyles';

export function ConversationA2UITabs({
  tabs,
  renderChild,
}: {
  readonly tabs: Extract<ConversationA2UINode, { component: 'Tabs' }>['tabs'];
  readonly renderChild: (node: ConversationA2UINode) => ReactNode;
}) {
  const [selection, setSelection] = useState<string | undefined>(undefined);
  const selected = tabs.find(tab => tab.child.id === selection) ?? tabs[0];
  const glass = useSectionSelectionGlass(selected?.child.id ?? '');
  if (!selected) return null;
  // Selection changes only local presentation. No callback leaves this surface.
  return (
    <View style={styles.stack}>
      <View accessibilityRole="tablist" style={styles.tabList}>
        {/* Answer tabs may wrap, so the shared capsule follows their measured
            frames instead of the single-row selector. */}
        <SectionSelectionGlass
          target={glass.target}
          testID="conversation-a2ui-tab-selection-glass"
        />
        {tabs.map(tab => (
          <Pressable
            key={tab.child.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === selected }}
            onLayout={event => glass.onTabLayout(tab.child.id, event)}
            onPress={() => setSelection(tab.child.id)}
            style={styles.tab}
          >
            <AppText allowFontScaling>{tab.title}</AppText>
          </Pressable>
        ))}
      </View>
      <Fragment key={selected.child.id}>{renderChild(selected.child)}</Fragment>
    </View>
  );
}
