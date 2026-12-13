import {
  Modal,
  StyleSheet,
  View,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { navigationText } from '../i18n/navigation';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import { PhotoZoomViewport } from './PhotoZoomViewport';
import { usePhotoViewerRail } from './usePhotoViewerRail';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
} from '../navigation/navigationRootLayout';

const closeActionId = 'page:close-photo';
const deleteActionId = 'page:delete-photo';

type PhotoDelete = { readonly label: string; readonly onPress: () => void };

/** Presents already-admitted pixels. The caller owns source identity and dismissal. */
export function FullScreenPhotoViewer({
  photoURI,
  imageCache,
  onClose,
  onError = onClose,
  closeLabel = navigationText.close.accessibilityLabel,
  imageLabel,
  deletePhoto,
  testID,
}: {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly onClose: () => void;
  readonly onError?: () => void;
  readonly closeLabel?: string;
  readonly imageLabel: string;
  readonly deletePhoto?: PhotoDelete;
  readonly testID: string;
}) {
  return (
    <Modal
      visible
      presentationStyle="fullScreen"
      animationType="fade"
      supportedOrientations={[
        'portrait',
        'portrait-upside-down',
        'landscape-left',
        'landscape-right',
      ]}
      onRequestClose={onClose}
      testID={testID}
    >
      <SafeAreaProvider>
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
      </SafeAreaProvider>
    </Modal>
  );
}

/** The modal owns its own safe area and glass surface. Keep the zoom host
 * mounted when the app sidebar changes sides or adapts to compact size. */
function PhotoViewerStage({
  photoURI,
  imageCache,
  onClose,
  onError,
  closeLabel,
  imageLabel,
  deletePhoto,
  testID,
}: {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly onClose: () => void;
  readonly onError: () => void;
  readonly closeLabel: string;
  readonly imageLabel: string;
  readonly deletePhoto?: PhotoDelete;
  readonly testID: string;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const rail = usePhotoViewerRail(width, height, insets);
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
    rail &&
    deletePhoto &&
    fitsNavigationRailSegment(
      height,
      rail.top,
      rail.bottom,
      2 * NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
        NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
    )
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
  const close = (
    <NavigationGlassSurface
      actions={remove ? [action, remove] : [action]}
      isPageDock
      layoutMode={rail?.side ?? 'bottom'}
      onAction={({ nativeEvent }) => {
        if (nativeEvent.id === closeActionId) onClose();
        if (nativeEvent.id === deleteActionId && remove) deletePhoto?.onPress();
      }}
      railTopInset={rail?.top}
      railBottomInset={rail?.bottom}
      railRightInset={rail?.edge}
      // Keep the modal rail local rather than portal its control outside
      // the accessibility-modal group into another window/route owner.
      style={
        rail
          ? [styles.railSurface, { width: rail.controlWidth }]
          : styles.compactSurface
      }
      testID={testID + '-close-surface'}
    >
      <View
        style={[
          styles.fallbackClose,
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
          disabled={false}
          isDarkAppearance={isDark}
          onPress={onClose}
          symbol={action.systemImageName}
          circular={!rail}
          rail={!!rail}
          testID={action.testID}
        />
        {remove && deletePhoto ? (
          <NavigationActionButton
            accessibilityLabel={remove.accessibilityLabel}
            disabled={false}
            isDarkAppearance={isDark}
            onPress={deletePhoto.onPress}
            symbol={remove.systemImageName}
            rail
            testID={remove.testID}
          />
        ) : null}
      </View>
    </NavigationGlassSurface>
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
      <SafeAreaView
        pointerEvents="box-none"
        edges={rail ? [] : ['top', 'left', 'right']}
        style={
          rail
            ? [
                styles.controlsSide,
                { width: rail.laneWidth },
                rail.side === 'left'
                  ? styles.controlsLeft
                  : styles.controlsRight,
              ]
            : styles.compactBar
        }
        testID={testID + '-controls'}
      >
        {close}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Photos are viewed on a fixed black stage in both appearances.
  screen: { flex: 1, backgroundColor: '#000' },
  railSurface: { height: '100%', padding: 0 },
  fallbackClose: { alignItems: 'flex-end' },
  controlsSide: { position: 'absolute', top: 0, bottom: 0 },
  // Respect the physical side reported by UIKit, independently of the reading direction.
  controlsLeft: { left: 0, alignItems: 'flex-start' },
  controlsRight: { right: 0, alignItems: 'flex-end' },
  compactBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'flex-end',
  },
  compactSurface: { width: 72 },
  stage: { flex: 1, minWidth: 0, minHeight: 0 },
});
