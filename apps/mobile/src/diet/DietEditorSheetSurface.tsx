import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { NavigationGeometryProvider } from '../navigation/NavigationGeometryProvider';
import { useDietFoodSearchRail } from './useDietFoodSearchRail';
import { DietEditorScrollInsetsContext } from './DietEditorEdgeScrollView';
import { DietFoodSearchClose } from './DietFoodSearchClose';
import { appFontSizes } from '../layout/appTypography';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../navigation/useNavigationPrimaryAction';

type Props = {
  readonly title?: string;
  readonly glassBack?: boolean;
  readonly onCancel: () => void;
  readonly cancelTestID: string;
  readonly cancelDisabled?: boolean;
  readonly hideHeader?: boolean;
  readonly maxWidth?: number;
  readonly testID?: string;
  readonly trailingAction?: ReactNode;
  readonly glassClose?: boolean;
  readonly edgeScrollIndicators?: boolean;
  readonly editRail?: 'portion' | 'snapshot' | 'custom';
  readonly children: ReactNode;
};

/** Use a single sheet background and a bounded action header inside the modal. */
export function DietEditorSheetSurface(props: Props) {
  return (
    <SafeAreaProvider>
      {props.glassClose ? (
        <NavigationGeometryProvider>
          <DietEditorSheetStage {...props} />
        </NavigationGeometryProvider>
      ) : (
        <DietEditorSheetStage {...props} />
      )}
    </SafeAreaProvider>
  );
}

function DietEditorSheetStage({
  title,
  onCancel,
  cancelTestID,
  cancelDisabled,
  hideHeader,
  maxWidth = 560,
  testID,
  trailingAction,
  glassClose = false,
  glassBack = false,
  edgeScrollIndicators = false,
  editRail,
  children,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const [frame, setFrame] = useState<{ width: number; height: number }>();
  const insets = useSafeAreaInsets();
  const rail = useDietFoodSearchRail(
    frame,
    insets,
    editRail === 'custom' ? 3 : editRail ? 2 : undefined,
    glassClose && !hideHeader,
  );
  const { host, actions } = useNavigationPrimaryActionHost(
    'diet-food-editor-modal',
  );
  const railActions = editRail && rail ? actions : undefined;
  const leftInset = Math.max(
    insets.left,
    rail?.side === 'left' ? rail.laneWidth : 0,
  );
  const rightInset = Math.max(
    insets.right,
    rail?.side === 'right' ? rail.laneWidth : 0,
  );
  const remaining = (frame?.width ?? 0) - leftInset - rightInset;
  const centeredGutter = Math.max(0, (remaining - maxWidth) / 2);
  const scrollInsets = edgeScrollIndicators
    ? {
        left: remaining > 0 ? leftInset + centeredGutter : 0,
        right: remaining > 0 ? rightInset + centeredGutter : 0,
        mirrorIndicator: remaining > 0 && rail?.side === 'left',
      }
    : undefined;

  const close = glassClose ? (
    <DietFoodSearchClose
      back={glassBack || Boolean(rail && editRail === 'portion')}
      railActions={railActions}
      close={onCancel}
      disabled={cancelDisabled}
      testID={cancelTestID}
      rail={rail}
    />
  ) : null;
  // A sheet can be substantially narrower than the window on unfolded devices.
  const laneWidth = Math.min(width, maxWidth, measuredWidth ?? width);
  const stacked = laneWidth < 380 || fontScale >= 1.5;
  const heading = title ? (
    <AppText
      accessibilityRole="header"
      style={[styles.title, !stacked && styles.titleInline]}
    >
      {title}
    </AppText>
  ) : null;
  const cancel = (
    <AppButton
      disabled={cancelDisabled}
      onPress={onCancel}
      size="compact"
      testID={cancelTestID}
      title={t('diet.cancel')}
      variant="cancel"
    />
  );
  return (
    <View style={styles.surface} testID={testID}>
      <View
        style={styles.screen}
        onLayout={
          glassClose
            ? ({ nativeEvent: { layout } }) => {
                setFrame(previous =>
                  previous?.width === layout.width &&
                  previous.height === layout.height
                    ? previous
                    : { width: layout.width, height: layout.height },
                );
              }
            : undefined
        }
      >
        {rail && (
          <View
            style={[
              styles.side,
              rail.side === 'left' ? styles.left : styles.right,
            ]}
          >
            {close}
          </View>
        )}
        <SafeAreaView style={styles.screen}>
          <View
            style={[
              styles.screen,
              rail?.side === 'left' && {
                paddingLeft: Math.max(0, rail.laneWidth - insets.left),
              },
              rail?.side === 'right' && {
                paddingRight: Math.max(0, rail.laneWidth - insets.right),
              },
            ]}
          >
            <View
              onLayout={({ nativeEvent }) =>
                setMeasuredWidth(nativeEvent.layout.width)
              }
              style={[styles.lane, { maxWidth }]}
            >
              {!hideHeader && (!rail || heading || trailingAction) && (
                <View style={styles.header}>
                  {stacked && heading}
                  <View style={styles.actions}>
                    {glassClose ? (rail ? null : close) : cancel}
                    {!stacked && heading}
                    {trailingAction ??
                      (heading && !stacked && !rail && (
                        <View
                          style={
                            glassClose ? styles.glassSpacer : styles.spacer
                          }
                        />
                      ))}
                  </View>
                </View>
              )}
              <DietEditorScrollInsetsContext.Provider value={scrollInsets}>
                {editRail ? (
                  <NavigationPrimaryActionContext.Provider
                    value={rail ? host : null}
                  >
                    {children}
                  </NavigationPrimaryActionContext.Provider>
                ) : (
                  children
                )}
              </DietEditorScrollInsetsContext.Provider>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, minWidth: 0 },
  side: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
  surface: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  lane: {
    alignSelf: 'center',
    flex: 1,
    width: '100%',
  },
  header: {
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.xs,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: appSpacing.xs,
  },
  title: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
    textAlign: 'center',
  },
  titleInline: { flex: 1 },
  spacer: { width: 60 },
  glassSpacer: { width: 72 },
});
