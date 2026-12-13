import { t } from '../i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Switch, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appColors } from '../layout/appColors';
import {
  defaultDisplay,
  shareLayout,
  type MealDisplay,
} from './mealShareLayout';
import type { MealExportChoice } from './mealPhotoExport';
import { useDietRepository } from './dietSession';
import { useMealPhotoFiles } from './MealPhotoView';

const labels = {
  collage: t('diet.share.collage'),
  slot: t('diet.share.slot'),
  menu: t('diet.share.menu'),
  party: t('diet.share.party'),
  nutrition: t('diet.share.nutrition'),
  brand: t('diet.share.brand'),
};
/** A new selection never inherits a previous opt-in to nutrition or party size. */
export function useShareLayout(
  choices: readonly MealExportChoice[],
  disabled: boolean,
) {
  const key = choices.flatMap(c => c.photoIds).join(',');
  const [selection, setSelection] = useState({ key, options: defaultDisplay });
  const options = key === selection.key ? selection.options : defaultDisplay;
  if (key !== selection.key) setSelection({ key, options });
  const layout = shareLayout(choices, options);
  // The retry notice can outlive the selection and its sharing permissions.
  const latest = useRef(layout);
  useLayoutEffect(() => {
    latest.current = layout;
  }, [layout]);
  return {
    layout,
    readLayout: () => latest.current,
    options,
    disabled,
    change: (name: keyof MealDisplay) =>
      setSelection({ key, options: { ...options, [name]: !options[name] } }),
  };
}

export function MealSharePreview({
  layout,
  options,
  change,
  disabled,
}: ReturnType<typeof useShareLayout>) {
  const files = useMealPhotoFiles(
    useDietRepository(),
    layout.items.map(i => i.id),
    true,
  );
  if (!layout.items.length) return null;
  const collage = Boolean(layout.heading);
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header">
        {collage
          ? t('diet.share.collagePreview')
          : t('diet.share.photoPreview', { count: layout.items.length })}
      </Text>
      {!layout.available && layout.items.length > 1 ? (
        <Text accessibilityLiveRegion="polite">{t('diet.share.limit')}</Text>
      ) : null}
      {layout.heading ? <Text>{layout.heading}</Text> : null}
      <View style={styles.grid}>
        {layout.items.map(item => {
          const uri = files?.[item.id]?.thumbnail;
          return (
            <View
              key={item.id}
              style={
                !collage
                  ? styles.single
                  : layout.items.length > 4
                    ? styles.third
                    : styles.half
              }
            >
              {uri ? (
                <Image
                  resizeMode="contain"
                  style={styles.image}
                  source={{ uri }}
                />
              ) : null}
              <Text>{item.text}</Text>
              {item.caption ? <Text>{item.caption}</Text> : null}
            </View>
          );
        })}
      </View>
      {(Object.keys(labels) as (keyof MealDisplay)[]).map(name =>
        (name === 'collage' && !layout.available) ||
        (name === 'slot' && !collage) ? null : (
          <View key={name} style={styles.row}>
            <Text>{labels[name]}</Text>
            <Switch
              accessibilityLabel={labels[name]}
              disabled={disabled}
              value={options[name]}
              onValueChange={() => change(name)}
            />
          </View>
        ),
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  panel: {
    gap: appSpacing.md,
    backgroundColor: appColors.surface,
    padding: appSpacing.md,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: '1%',
    rowGap: appSpacing.sm,
  },
  single: { width: '100%' },
  third: { width: '32%' },
  half: { width: '49%' },
  image: { width: '100%', aspectRatio: 1 },
  row: {
    minHeight: 44,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
