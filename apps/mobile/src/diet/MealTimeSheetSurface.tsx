import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';
import {
  useModalScrollViewport,
  type ModalCenteredScrollMeasurement,
} from '../layout/ModalCenteredScrollClearance';
import { useTopActionContentTop } from '../layout/useTopActionContentTop';
import { appSpacing } from '../layout/appSpacing';

const maximumContentWidth = 456;

type Props = {
  readonly children: ReactNode;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  readonly saveDisabled: boolean;
};

export function MealTimeSheetSurface({
  children,
  onCancel,
  onSave,
  saveDisabled,
}: Props) {
  const [content, setContent] = useState<ModalCenteredScrollMeasurement>();
  return (
    <ConfirmActionSheetSurface
      centeredScroll={content}
      cancel={{
        id: 'page:cancel-meal-time',
        label: t('diet.cancel'),
        testID: 'diet-meal-time-cancel',
      }}
      confirm={{
        id: 'page:save-meal-time',
        label: t('diet.time.save'),
        testID: 'diet-meal-time-save',
      }}
      confirmDisabled={saveDisabled}
      dockTestID="diet-meal-time-actions"
      onCancel={onCancel}
      onConfirm={onSave}
      windowTestID="diet-meal-time-window"
    >
      <MealTimeScroll onMeasured={setContent}>{children}</MealTimeScroll>
    </ConfirmActionSheetSurface>
  );
}

function MealTimeScroll({
  children,
  onMeasured,
}: {
  readonly children: ReactNode;
  readonly onMeasured: (measurement: ModalCenteredScrollMeasurement) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const viewport = useModalScrollViewport();
  const contentTop = useTopActionContentTop();
  const report = useCallback(
    (width: number) => {
      if (
        !viewport ||
        !viewport.isCurrent() ||
        !Number.isFinite(width) ||
        width <= 0
      )
        return;
      onMeasured({
        viewport: viewport.key,
        width,
        maximumWidth: maximumContentWidth,
      });
    },
    [onMeasured, viewport],
  );
  useLayoutEffect(() => {
    let current = true;
    if (viewport)
      ref.current?.measure?.((_x, _y, width) => {
        if (current) report(width);
      });
    return () => {
      current = false;
    };
  }, [report, viewport]);
  return (
    <ScrollView
      contentContainerStyle={[
        styles.scroll,
        contentTop !== undefined && { paddingTop: contentTop - appSpacing.xl },
      ]}
      testID="diet-meal-time-sheet"
    >
      <View
        collapsable={false}
        onLayout={({ nativeEvent }) => report(nativeEvent.layout.width)}
        ref={ref}
        style={styles.content}
        testID="diet-meal-time-scroll-content"
      >
        {children}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { alignItems: 'center' },
  content: {
    gap: appSpacing.lg,
    maxWidth: maximumContentWidth,
    padding: appSpacing.xl,
    width: '100%',
  },
});
