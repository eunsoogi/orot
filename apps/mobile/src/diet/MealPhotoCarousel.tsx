import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ViewProps } from 'react-native';
import { t } from '../i18n';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import type { useMealPhotoPager } from './useMealPhotoPager';

type Photo = { readonly id: string };
type Accessibility = Pick<
  ViewProps,
  | 'accessible'
  | 'accessibilityActions'
  | 'accessibilityElementsHidden'
  | 'accessibilityHint'
  | 'accessibilityLabel'
  | 'accessibilityRole'
  | 'importantForAccessibility'
  | 'onAccessibilityAction'
>;

/** Renders only the already-admitted ordered photo views. The caller retains
 * thumbnail/full-file choice, card actions and the existing source owner. */
export function MealPhotoCarousel<P extends Photo>({
  photos,
  pager,
  style,
  testID,
  scrollTestID,
  accessibility,
  renderPhoto,
  overlay,
  onDragStart,
}: {
  readonly photos: readonly P[];
  readonly pager: ReturnType<typeof useMealPhotoPager>;
  readonly style: ViewProps['style'];
  readonly testID: string;
  readonly scrollTestID?: string;
  readonly accessibility?: Accessibility;
  readonly renderPhoto: (photo: P) => ReactNode;
  readonly overlay?: ReactNode;
  readonly onDragStart?: () => void;
}) {
  const only = photos[0];
  const multiple = photos.length > 1;
  return (
    <View
      {...accessibility}
      onLayout={pager.onLayout}
      style={style}
      testID={testID}
    >
      {multiple ? (
        <ScrollView
          key={pager.scope}
          horizontal
          directionalLockEnabled
          onContentSizeChange={pager.onContentSizeChange}
          onMomentumScrollEnd={pager.onMomentumScrollEnd}
          onScrollBeginDrag={() => {
            if (pager.onScrollBeginDrag()) onDragStart?.();
          }}
          pagingEnabled
          ref={pager.pager}
          showsHorizontalScrollIndicator={false}
          testID={scrollTestID}
        >
          {photos.map(photo => (
            <View key={photo.id} style={{ width: pager.width }}>
              {renderPhoto(photo)}
            </View>
          ))}
        </ScrollView>
      ) : only ? (
        <View key={pager.scope} style={styles.single}>
          {renderPhoto(only)}
        </View>
      ) : null}
      {overlay}
      {multiple ? (
        <MealPhotoCapsule
          style={styles.badge}
          text={t('diet.photoPosition', {
            index: pager.page + 1,
            count: photos.length,
          })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  single: { width: '100%', height: '100%' },
  badge: { right: 12, top: 12 },
});
