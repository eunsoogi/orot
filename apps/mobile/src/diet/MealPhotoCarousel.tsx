import { useState, type ReactNode } from 'react';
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

/** Pages kept mounted on each side of the visible one, so memory does not grow with the meal. */
const PAGE_REACH = 2;

/** Renders only the already-admitted ordered photo views. The caller retains
 * thumbnail/full-file choice, card actions and the existing source owner.
 * Pages far from the visible one keep their width but load no photo. */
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
  // `pager.page` settles only when scrolling ends, so fast swipes follow the offset too.
  const [passing, setPassing] = useState({
    scope: pager.scope,
    page: pager.page,
  });
  const near = (index: number) =>
    Math.abs(index - pager.page) <= PAGE_REACH ||
    (passing.scope === pager.scope &&
      Math.abs(index - passing.page) <= PAGE_REACH);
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
          onScroll={
            photos.length > PAGE_REACH + 1
              ? ({ nativeEvent }) => {
                  if (pager.width <= 0) return;
                  const page = Math.round(
                    nativeEvent.contentOffset.x / pager.width,
                  );
                  setPassing(previous =>
                    previous.scope === pager.scope && previous.page === page
                      ? previous
                      : { scope: pager.scope, page },
                  );
                }
              : undefined
          }
          scrollEventThrottle={32}
          pagingEnabled
          ref={pager.pager}
          showsHorizontalScrollIndicator={false}
          testID={scrollTestID}
        >
          {photos.map((photo, index) => (
            <View key={photo.id} style={{ width: pager.width }}>
              {near(index) ? renderPhoto(photo) : null}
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
