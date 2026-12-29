import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { appSpacing } from './appSpacing';
import {
  SectionSelectionGlass,
  useSectionSelectionGlass,
} from './SectionSelectionGlass';
import { sectionTabStyles as tabs } from './sectionTabPresentation';

type Option<Id> = Readonly<{
  id: Id;
  title: string;
  /** Tells same-titled options apart for assistive technology. */
  accessibilityLabel?: string;
  leading?: ReactNode;
}>;

/** The Provider & Model tab row also serves intrinsic-width, scrolling filters. */
export function SectionGlassSelector<Id extends string>({
  options,
  selected,
  onSelect,
  optionTestID,
  glassTestID,
  disabled,
  layout = 'equal',
  role = 'tab',
}: {
  readonly options: readonly Option<Id>[];
  readonly selected: Id;
  readonly onSelect: (id: Id) => void;
  readonly optionTestID: (id: Id) => string;
  readonly glassTestID: string;
  readonly disabled?: boolean;
  readonly layout?: 'equal' | 'intrinsic';
  readonly role?: 'tab' | 'button' | 'radio';
}) {
  const glass = useSectionSelectionGlass(selected);
  const intrinsic = layout === 'intrinsic';
  return (
    <View style={intrinsic ? [tabs.tabs, styles.intrinsicRow] : tabs.tabs}>
      <SectionSelectionGlass target={glass.target} testID={glassTestID} />
      {options.map(({ id, title, accessibilityLabel, leading }) => (
        <Pressable
          key={id}
          accessibilityRole={role}
          accessibilityLabel={accessibilityLabel}
          accessibilityState={
            disabled === undefined
              ? { selected: selected === id }
              : { selected: selected === id, disabled }
          }
          disabled={disabled}
          testID={optionTestID(id)}
          onLayout={event => glass.onTabLayout(id, event)}
          style={intrinsic ? [tabs.tab, styles.intrinsicTab] : tabs.tab}
          onPress={() => onSelect(id)}
        >
          {leading}
          <AppText
            style={[tabs.label, selected === id && tabs.glassSelectedLabel]}
          >
            {title}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  intrinsicRow: { alignSelf: 'flex-start', flexShrink: 0 },
  intrinsicTab: {
    flex: 0,
    minWidth: 44,
    flexDirection: 'row',
    gap: appSpacing.tight,
  },
});
