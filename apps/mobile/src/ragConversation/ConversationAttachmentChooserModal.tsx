import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { NativeGlassBackdrop } from '../layout/NativeGlassBackdrop';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { useNavigationOcclusion } from '../navigation/useNavigationContentInset';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { DockedKeyboardContext } from '../navigation/useDockedKeyboardPadding';
import type { NavigationGeometryRect } from '../navigation/navigationGeometry';
import { t } from '../i18n';
import { attachmentPopoverLayout } from './attachmentPopoverLayout';

function usePopover(anchor: RefObject<React.ComponentRef<typeof View> | null>) {
  const { width, height, fontScale } = useWindowDimensions();
  const { systemInsets, viewportInsets } = useNavigationOcclusion();
  const scene = useNavigationGeometry();
  const docked = useContext(DockedKeyboardContext);
  const keyboard = docked?.visible
    ? docked.height
    : Math.max(0, height - (scene?.dockedKeyboardFrame?.y ?? height));
  const [rect, setRect] = useState<NavigationGeometryRect>();
  const request = useRef({ ticket: 0 }).current;
  const measure = useCallback(() => {
    const ticket = ++request.ticket;
    anchor.current?.measureInWindow?.((x, y, w, h) => {
      if (
        ticket !== request.ticket ||
        ![x, y, w, h].every(Number.isFinite) ||
        w <= 0 ||
        h <= 0
      )
        return;
      setRect({ x, y, width: w, height: h });
    });
  }, [anchor, request]);
  useLayoutEffect(() => {
    measure();
    return () => {
      request.ticket++;
    };
  }, [
    measure,
    request,
    width,
    height,
    keyboard,
    fontScale,
    scene,
    viewportInsets.left,
    viewportInsets.right,
  ]);
  return {
    measure,
    position: attachmentPopoverLayout({
      width,
      height,
      fontScale,
      keyboard,
      anchor: rect,
      regions: scene?.usableRegions,
      insets: systemInsets,
      viewport: viewportInsets,
    }),
  };
}

export function AttachmentChooserModal({
  visible,
  anchor,
  cancel,
  dismissed,
  children,
}: {
  readonly visible: boolean;
  readonly anchor: RefObject<React.ComponentRef<typeof View> | null>;
  readonly cancel: () => void;
  readonly dismissed: () => void;
  readonly children: ReactNode;
}) {
  const { position, measure } = usePopover(anchor);
  const reduced = useContext(NavigationMotionContext);
  const scale = useRef(new Animated.Value(reduced ? 1 : 0.84)).current;
  const shown = useRef(false);
  useLayoutEffect(() => {
    if (reduced) {
      scale.stopAnimation();
      scale.setValue(1);
    }
    return () => scale.stopAnimation();
  }, [reduced, scale]);
  const present = () => {
    measure();
    if (shown.current || reduced) return;
    shown.current = true;
    Animated.timing(scale, {
      toValue: 1,
      duration: 170,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };
  return (
    <Modal
      testID="conversation-attachment-sheet"
      visible={visible}
      transparent
      presentationStyle="overFullScreen"
      animationType="none"
      supportedOrientations={['portrait', 'landscape', 'portrait-upside-down']}
      onShow={present}
      onRequestClose={cancel}
      onDismiss={dismissed}
    >
      <View
        style={styles.window}
        accessibilityViewIsModal
        onAccessibilityEscape={cancel}
        onLayout={measure}
        testID="conversation-attachments-window"
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          testID="conversation-attachments-outside"
          accessibilityRole="button"
          accessibilityLabel={t('ragConversation.photo.consentCancel')}
          onPress={cancel}
        />
        <Animated.View
          testID="conversation-attachments-card"
          style={[
            styles.card,
            position,
            !reduced && { transform: [{ scale }] },
          ]}
          onAccessibilityEscape={cancel}
        >
          <NativeGlassBackdrop
            testID="conversation-attachments-glass"
            canvasColor={appColors.surface}
          />
          <ScrollView
            accessibilityLabel={t('ragConversation.attachment.open')}
            contentContainerStyle={styles.content}
            alwaysBounceVertical={false}
            keyboardShouldPersistTaps="always"
            contentInsetAdjustmentBehavior="never"
          >
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1 },
  card: {
    position: 'absolute',
    overflow: 'hidden',
    borderRadius: appRadii.glass,
    borderCurve: 'continuous',
    transformOrigin: 'left bottom',
  },
  content: { padding: appSpacing.md },
});
