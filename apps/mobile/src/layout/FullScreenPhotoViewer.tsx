import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppSymbol } from './AppSymbol';
import { appSpacing } from './appSpacing';

/** Presents already-admitted pixels. The caller owns source identity and dismissal. */
export function FullScreenPhotoViewer({
  photoURI,
  onClose,
  onError = onClose,
  closeLabel,
  imageLabel,
  testID,
}: {
  readonly photoURI: string;
  readonly onClose: () => void;
  readonly onError?: () => void;
  readonly closeLabel: string;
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
        <View
          style={styles.screen}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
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
              source={{ uri: photoURI }}
              style={styles.photo}
              testID={testID + '-image'}
            />
          </ScrollView>
          <SafeAreaView
            edges={['top', 'left', 'right']}
            pointerEvents="box-none"
            style={styles.controls}
            testID={testID + '-controls'}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={closeLabel}
              onPress={onClose}
              style={styles.close}
              testID={testID + '-close'}
            >
              <AppSymbol
                name="xmark"
                size={22}
                // eslint-disable-next-line orot-design/no-raw-color-literals -- The media viewer is always black, so the close glyph stays white (21:1) in both appearances.
                color="#fff"
              />
            </Pressable>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Photos are viewed on a fixed black stage in both appearances.
  screen: { flex: 1, backgroundColor: '#000' },
  controls: { position: 'absolute', top: 0, left: 0, right: 0 },
  close: {
    alignSelf: 'flex-end',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
    minHeight: 44,
    marginRight: appSpacing.sm,
  },
  viewport: { flex: 1 },
  content: { flexGrow: 1 },
  photo: { width: '100%', height: '100%' },
});
