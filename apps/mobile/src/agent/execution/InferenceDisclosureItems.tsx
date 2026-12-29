import { Pressable, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { AppPill } from '../../layout/AppPill';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { disclosureStyles as styles } from './InferenceDisclosureStyles';
import type { DisclosureItem, DisclosureItems } from './useDisclosureItems';

function Tick({
  checked,
  symbol,
}: {
  readonly checked: boolean;
  readonly symbol: string;
}) {
  return (
    <AppSymbol
      color={checked ? appColors.primaryText : appColors.secondary}
      name={checked ? symbol : 'circle'}
      size={22}
    />
  );
}

const testIDs = {
  transfer: 'inference-disclosure-transfer',
  overseas: 'inference-disclosure-overseas-transfer',
} as const;

/** One tick for everything, then each required item with its own full text. */
export function InferenceDisclosureItems({
  choice: { items, ticks, all, toggle, toggleAll, open },
  titles,
  stacked,
}: {
  readonly choice: DisclosureItems;
  readonly titles: Readonly<Record<DisclosureItem, string>>;
  /** Large text puts the full-text button under its item. */
  readonly stacked: boolean;
}) {
  return (
    <>
      <Pressable
        accessibilityLabel={t('inferenceDisclosure.all')}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: all }}
        onPress={toggleAll}
        style={[styles.card, styles.all]}
        testID="inference-disclosure-all-checkbox"
      >
        <Tick checked={all} symbol="checkmark.circle.fill" />
        <Text style={styles.allTitle}>{t('inferenceDisclosure.all')}</Text>
      </Pressable>
      <View style={styles.card} testID="inference-disclosure-items">
        {items.map((item, index) => (
          <View
            key={item}
            style={[
              styles.item,
              stacked && styles.itemStacked,
              index > 0 && styles.itemDivider,
            ]}
          >
            <Pressable
              accessibilityLabel={`${t('inferenceDisclosure.required')}, ${titles[item]}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: ticks[item] }}
              onPress={() => toggle(item)}
              style={[styles.itemChoice, !stacked && styles.itemChoiceInline]}
              testID={`${testIDs[item]}-checkbox`}
            >
              <Tick checked={ticks[item]} symbol="checkmark" />
              <AppPill
                label={t('inferenceDisclosure.required')}
                tone="filled"
              />
              <Text style={styles.itemTitle}>{titles[item]}</Text>
            </Pressable>
            <Pressable
              accessibilityLabel={t('inferenceDisclosure.viewAllLabel', {
                item: titles[item],
              })}
              accessibilityRole="button"
              onPress={() => open(item)}
              style={styles.itemDetail}
              testID={`${testIDs[item]}-detail`}
            >
              <Text style={styles.itemDetailText}>
                {t('inferenceDisclosure.viewAll')}
              </Text>
              <AppSymbol
                color={appColors.secondary}
                name="chevron.right"
                size={12}
              />
            </Pressable>
          </View>
        ))}
      </View>
    </>
  );
}
