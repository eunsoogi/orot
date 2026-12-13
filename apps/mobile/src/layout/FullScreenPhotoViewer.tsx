import {
  Image,
  Modal,
  ScrollView,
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
import { usePhotoViewerRail } from './usePhotoViewerRail';

const closeActionId = 'page:close-photo';

/** Presents already-admitted pixels. The caller owns source identity and dismissal. */
export function FullScreenPhotoViewer({
  photoURI,
  imageCache,
  onClose,
  onError = onClose,
  closeLabel = navigationText.close.accessibilityLabel,
  imageLabel,
  testID,
}: {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly onClose: () => void;
  readonly onError?: () => void;
  readonly closeLabel?: string;
  readonly imageLabel: string;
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
  testID,
}: {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly onClose: () => void;
  readonly onError: () => void;
  readonly closeLabel: string;
  readonly imageLabel: string;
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
  const close = (
    <NavigationGlassSurface
      actions={[action]}
      isPageDock
      layoutMode={rail?.side ?? 'bottom'}
      onAction={({ nativeEvent }) => {
        if (nativeEvent.id === closeActionId) onClose();
      }}
      railTopInset={rail?.top}
      railBottomInset={rail?.bottom}
      railRightInset={rail?.edge}
      // Keep the modal rail local rather than portal its control outside
      // the accessibility-modal group into another window/route owner.
      style={
        rail ? [styles.railSurface, { width: rail.controlWidth }] : undefined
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
      </View>
    </NavigationGlassSurface>
  );
  return (
    <View
      style={[
        styles.screen,
        rail
          ? rail.side === 'left'
            ? styles.railLeft
            : styles.railRight
          : undefined,
      ]}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
    >
      <SafeAreaView
        edges={
          rail?.side === 'left'
            ? ['top', 'right', 'bottom']
            : rail
              ? ['top', 'left', 'bottom']
              : ['top', 'left', 'right']
        }
        style={styles.stage}
        testID={testID + '-stage'}
      >
        <ScrollView
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          bouncesZoom
          centerContent
          contentContainerStyle={styles.content}
          maximumZoomScale={4}
          minimumZoomScale={1}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          style={styles.viewport}
          testID={testID + '-zoom'}
        >
          <Image
            accessibilityRole="image"
            accessibilityLabel={imageLabel}
            onError={onError}
            resizeMode="contain"
            // Selected stamped files may acquire new verified pixels at the same URL.
            source={
              imageCache
                ? { uri: photoURI, cache: imageCache }
                : { uri: photoURI }
            }
            style={styles.photo}
            testID={testID + '-image'}
          />
        </ScrollView>
      </SafeAreaView>
      <SafeAreaView
        edges={rail ? [] : ['bottom', 'left', 'right']}
        style={
          rail
            ? [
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
  // The app sidebar's observed sides are physical, not translated by RTL.
  railLeft: { direction: 'ltr', flexDirection: 'row-reverse' },
  railRight: { direction: 'ltr', flexDirection: 'row' },
  railSurface: { height: '100%', padding: 0 },
  fallbackClose: { alignItems: 'flex-end' },
  controlsLeft: { alignItems: 'flex-start' },
  controlsRight: { alignItems: 'flex-end' },
  compactBar: { flexShrink: 0 },
  stage: { flex: 1, minWidth: 0, minHeight: 0 },
  viewport: { flex: 1 },
  content: { flexGrow: 1 },
  photo: { width: '100%', height: '100%' },
});
