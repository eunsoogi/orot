import { Modal, StyleSheet, View, useColorScheme } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { navigationText } from '../i18n/navigation';
import { NavigationGeometryProvider } from '../navigation/NavigationGeometryProvider';
import {
  canFitModalRailActions,
  fullWindowOrientations,
  useModalCompactActionLane,
} from './MeasuredModalRail';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import { PhotoZoomViewport } from './PhotoZoomViewport';
import { FloatingModalPageActions } from './FloatingModalActionHeader';
import { modalGlassRailProps } from './usePhotoViewerRail';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from '../navigation/navigationRootLayout';
import { useRailPreservingFullscreen } from './useRailPreservingModal';
const closeActionId = 'page:close-photo';
const deleteActionId = 'page:delete-photo';
type PhotoDelete = { readonly label: string; readonly onPress: () => void };
type PhotoViewerProps = {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly onClose: () => void;
  readonly onError?: () => void;
  readonly closeLabel?: string;
  readonly imageLabel: string;
  readonly deletePhoto?: PhotoDelete;
  readonly testID: string;
};
export function FullScreenPhotoViewer({
  photoURI,
  imageCache,
  onClose,
  onError = onClose,
  closeLabel = navigationText.close.accessibilityLabel,
  imageLabel,
  deletePhoto,
  testID,
}: PhotoViewerProps) {
  const presentation = useRailPreservingFullscreen(true);
  return (
    <Modal
      visible
      presentationStyle={presentation}
      animationType="fade"
      supportedOrientations={fullWindowOrientations}
      onRequestClose={onClose}
      testID={testID}
    >
      <SafeAreaProvider>
        <NavigationGeometryProvider>
          <PhotoViewerStage
            photoURI={photoURI}
            imageCache={imageCache}
            onClose={onClose}
            onError={onError}
            closeLabel={closeLabel}
            imageLabel={imageLabel}
            deletePhoto={deletePhoto}
            testID={testID}
          />
        </NavigationGeometryProvider>
      </SafeAreaProvider>
    </Modal>
  );
}

function PhotoViewerStage({
  photoURI,
  imageCache,
  onClose,
  onError,
  closeLabel,
  imageLabel,
  deletePhoto,
  testID,
}: PhotoViewerProps & {
  readonly onError: () => void;
  readonly closeLabel: string;
}) {
  const insets = useSafeAreaInsets();
  const rail = useRetainedMeasuredModalRail(insets);
  const inert = rail?.authority?.startsWith('inert:') === true;
  const compact = useModalCompactActionLane();
  const top = !rail && compact.top;
  const isDark = useColorScheme() === 'dark';
  const action: NavigationGlassAction = {
    id: closeActionId,
    label: navigationText.close.label,
    accessibilityLabel: closeLabel,
    systemImageName: 'xmark',
    railAnchor: 'top',
    testID: testID + '-close',
  };
  const remove: NavigationGlassAction | undefined =
    deletePhoto &&
    ((top && compact.measured) || (rail && canFitModalRailActions(rail, 2)))
      ? {
          id: deleteActionId,
          label: deletePhoto.label,
          accessibilityLabel: deletePhoto.label,
          systemImageName: 'trash',
          destructive: true,
          railAnchor: 'top',
          testID: testID + '-delete',
        }
      : undefined;
  const actions = (remove ? [action, remove] : [action]).map(item =>
    inert ? { ...item, disabled: true } : item,
  );
  const activate = (id: string) => {
    if (inert) return;
    if (id === closeActionId) onClose();
    if (id === deleteActionId && remove) deletePhoto?.onPress();
  };
  const close = (
    <NavigationGlassSurface
      actions={actions}
      isPageDock
      {...modalGlassRailProps(rail)}
      dispatchRailAuthority={rail?.authority}
      onAction={({ nativeEvent }) => activate(nativeEvent.id)}
      style={
        rail
          ? [styles.railSurface, { width: rail.controlWidth }]
          : styles.compactSurface
      }
      fallbackStyle={rail ? undefined : styles.compactFallback}
      testID={testID + '-close-surface'}
    >
      <View
        style={[
          styles.fallbackClose,
          rail && styles.fallbackRail,
          rail
            ? {
                paddingTop: rail.top,
                ...(rail.side === 'left'
                  ? { paddingLeft: rail.edge }
                  : { paddingRight: rail.edge }),
              }
            : undefined,
        ]}
      >
        <NavigationActionButton
          accessibilityLabel={closeLabel}
          disabled={inert}
          isDarkAppearance={isDark}
          onPress={() => activate(closeActionId)}
          symbol={action.systemImageName}
          circular={!rail}
          rail={!!rail}
          testID={action.testID}
        />
        {remove && deletePhoto ? (
          <NavigationActionButton
            accessibilityLabel={remove.accessibilityLabel}
            disabled={inert}
            isDarkAppearance={isDark}
            onPress={() => activate(deleteActionId)}
            symbol={remove.systemImageName}
            destructive
            circular={!rail}
            rail={Boolean(rail)}
            testID={remove.testID}
          />
        ) : null}
      </View>
    </NavigationGlassSurface>
  );
  const controls = (
    <SafeAreaView
      pointerEvents="box-none"
      edges={rail ? [] : ['bottom', 'left', 'right']}
      style={
        rail
          ? [
              styles.controlsSide,
              { width: rail.laneWidth },
              rail.side === 'left' ? styles.controlsLeft : styles.controlsRight,
            ]
          : styles.compactBar
      }
      testID={testID + '-controls'}
    >
      {close}
    </SafeAreaView>
  );
  return (
    <View
      style={styles.screen}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
    >
      <View style={styles.stage} testID={testID + '-stage'}>
        <PhotoZoomViewport
          key={photoURI}
          photoURI={photoURI}
          imageCache={imageCache}
          imageLabel={imageLabel}
          onError={onError}
          testID={testID}
        />
      </View>
      {top ? (
        <FloatingModalPageActions
          actions={actions}
          onAction={activate}
          insets={insets}
          testID={testID + '-controls'}
        />
      ) : (
        controls
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Photos are viewed on a fixed black stage in both appearances.
  screen: { flex: 1, backgroundColor: '#000' },
  compactSurface: { width: 72 },
  railSurface: { height: '100%', padding: 0 },
  fallbackClose: { alignItems: 'flex-end' },
  fallbackRail: { gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING },
  controlsSide: { position: 'absolute', top: 0, bottom: 0 },
  controlsLeft: { left: 0, alignItems: 'flex-start' },
  controlsRight: { right: 0, alignItems: 'flex-end' },
  compactBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  compactFallback: {
    width: undefined,
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  },
  stage: { flex: 1, minWidth: 0, minHeight: 0 },
});
