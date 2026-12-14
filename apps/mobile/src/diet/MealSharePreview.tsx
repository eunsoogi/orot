import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import {
  mealPhotoNative,
  type RenderedMealPreview,
  type MealPhotoExportItem,
} from './mealPhotoNative';
import { AppButton } from '../layout/AppButton';

const labels = {
  collage: t('diet.share.collage'),
  slot: t('diet.share.slot'),
  menu: t('diet.share.menu'),
  party: t('diet.share.party'),
  nutrition: t('diet.share.nutrition'),
  brand: t('diet.share.brand'),
};
/** Verify every planned export item has a matching rendered preview digest. */
function hasMatchingDigests(
  plan: ReturnType<typeof shareLayout>,
  shown: readonly RenderedMealPreview[] | undefined,
): boolean {
  if (!plan.items.length || !shown?.length) return false;
  if (plan.heading) return Boolean(shown[0]?.digest);
  return plan.items.every(item =>
    Boolean(shown.find(image => image.name === item.name)?.digest),
  );
}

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
  const signature = JSON.stringify(layout.items);
  const [attempt, setAttempt] = useState(0);
  const [rendered, setRendered] = useState<{
    signature: string;
    images: RenderedMealPreview[];
    attempt: number;
  }>();
  useEffect(() => {
    if (signature === '[]') {
      setRendered(undefined);
      return;
    }
    let current = true;
    async function render() {
      try {
        const items: MealPhotoExportItem[] = JSON.parse(signature);
        const images = await mealPhotoNative().previewStampedPhotos(items);
        if (current) setRendered({ signature, images, attempt });
      } catch {
        if (current) setRendered({ signature, images: [], attempt });
      }
    }
    render();
    return () => {
      current = false;
    };
  }, [signature, attempt]);
  const images =
    rendered?.signature === signature && rendered.attempt === attempt
      ? rendered.images
      : undefined;
  const ready = hasMatchingDigests(layout, images);
  // A retry must read the latest rendered options, even when its notice was created earlier.
  const latest = useRef({ layout, images });
  useLayoutEffect(() => {
    latest.current = { layout, images };
  }, [layout, images]);
  return {
    layout,
    images,
    ready,
    retryPreview: () => setAttempt(n => n + 1),
    readLayout: () => {
      const { layout: plan, images: shown } = latest.current;
      if (plan.items.length && !hasMatchingDigests(plan, shown))
        throw { code: 'MEAL_PHOTO_PREVIEW_UNAVAILABLE' };
      return {
        ...plan,
        items: plan.items.map(item => ({
          ...item,
          previewDigest: plan.heading
            ? shown?.[0]?.digest
            : shown?.find(image => image.name === item.name)?.digest,
        })),
      };
    },
    options,
    disabled,
    change: (name: keyof MealDisplay) =>
      setSelection({ key, options: { ...options, [name]: !options[name] } }),
  };
}

export function MealSharePreview({
  layout,
  images,
  retryPreview,
  options,
  change,
  disabled,
}: ReturnType<typeof useShareLayout>) {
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
      {!images ? (
        <Text accessibilityLiveRegion="polite">
          {t('diet.export.preparing')}
        </Text>
      ) : !images.length ? (
        <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {t('diet.export.stampFailed')}
          </Text>
          <AppButton
            title={t('diet.retry')}
            onPress={retryPreview}
            disabled={disabled}
          />
        </>
      ) : (
        images.map((image, index) => (
          <Image
            accessible
            accessibilityLabel={
              collage
                ? t('diet.share.collagePreview')
                : t('diet.share.previewImage', {
                    number: index + 1,
                    total: images.length,
                  })
            }
            testID="diet-rendered-preview"
            key={image.name}
            resizeMode="contain"
            style={styles.image}
            source={{ uri: 'data:image/jpeg;base64,' + image.jpeg }}
          />
        ))
      )}
      {layout.items.map(item => (
        <View key={item.id}>
          <Text>{item.text}</Text>
          {item.caption ? <Text>{item.caption}</Text> : null}
        </View>
      ))}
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
  image: { width: '100%', aspectRatio: 4 / 5 },
  row: {
    minHeight: 44,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
