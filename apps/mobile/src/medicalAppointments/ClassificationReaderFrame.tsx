import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { appColors } from '../layout/appColors';
import { AppSymbol } from '../layout/AppSymbol';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import {
  MeasuredModalGeometry,
  useMeasuredModalCloseRail,
} from '../layout/MeasuredModalRail';

/** Optional non-layout reader observation; ordinary app routes provide none. */
export const ClassificationReaderObservationContext =
  createContext<ReactNode>(null);

/** Dismiss before invoking the original action so its consent Modal never competes with this reader. */
export function useClassificationReaderFrame(
  action: () => void,
  documents: readonly string[],
) {
  const [expanded, setExpanded] = useState(false);
  const [closing, setClosing] = useState(false);
  const active = useRef(true);
  const pending = useRef<{
    action: () => void;
    documents: readonly string[];
  } | null>(null);
  const latest = useRef({ action, documents });
  latest.current = { action, documents };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pending.current = null;
    };
  }, []);
  const close = () => {
    pending.current = null;
    setClosing(true);
    setExpanded(false);
  };
  return {
    expanded,
    closing,
    close,
    expand: () => {
      if (!closing) setExpanded(true);
    },
    execute: () => {
      if (closing || pending.current) return;
      if (!expanded) {
        action();
        return;
      }
      pending.current = { action, documents: [...documents] };
      setClosing(true);
      setExpanded(false);
    },
    dismissed: () => {
      if (!active.current) return;
      const queued = pending.current;
      pending.current = null;
      setClosing(false);
      // A newer model, recipient or screen callback invalidates an action queued under old context.
      if (
        queued &&
        queued.action === latest.current.action &&
        queued.documents.length === latest.current.documents.length &&
        queued.documents.every(
          (document, index) => document === latest.current.documents[index],
        )
      )
        queued.action();
    },
  };
}

/** A same-stage full-window reader is the escape path when the route lane cannot fit one scaled line. */
export function ClassificationReaderFrame({
  expanded,
  closing,
  close,
  dismissed,
  children,
}: {
  readonly expanded: boolean;
  readonly closing: boolean;
  readonly close: () => void;
  readonly dismissed: () => void;
  readonly children: ReactNode;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  const observation = useContext(ClassificationReaderObservationContext);
  return (
    <>
      {!expanded && !closing ? children : null}
      <Modal
        visible={expanded}
        animationType={reduceMotion ? 'none' : 'fade'}
        presentationStyle="fullScreen"
        supportedOrientations={[
          'portrait',
          'portrait-upside-down',
          'landscape-left',
          'landscape-right',
        ]}
        onRequestClose={close}
        onDismiss={dismissed}
        testID="classification-expanded-reader"
      >
        {expanded || closing ? (
          <MeasuredModalGeometry>
            <ClassificationReaderBody closing={closing} close={close}>
              {children}
              {observation}
            </ClassificationReaderBody>
          </MeasuredModalGeometry>
        ) : null}
      </Modal>
    </>
  );
}

function ClassificationReaderBody({
  children,
  close,
  closing,
}: {
  readonly children: ReactNode;
  readonly close: () => void;
  readonly closing: boolean;
}) {
  const rail = useMeasuredModalCloseRail(appSpacing.lg);
  const closeButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('medicalAppointments.closeReader')}
      accessibilityState={{ disabled: closing }}
      disabled={closing}
      onPress={close}
      testID="classification-close-reader"
      style={[styles.close, rail?.control]}
    >
      <AppSymbol name="xmark" size={20} />
    </Pressable>
  );
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      onAccessibilityEscape={closing ? undefined : close}
    >
      <SafeAreaView style={[styles.fill, rail?.content]}>
        {!rail && (
          <FloatingModalActionHeader
            label={t('medicalAppointments.closeReader')}
            onPress={close}
            disabled={closing}
            testID="classification-close-reader"
          />
        )}
        {children}
      </SafeAreaView>
      {rail ? closeButton : null}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  fill: {
    flex: 1,
    paddingHorizontal: appSpacing.lg,
    backgroundColor: appColors.background,
  },
  close: {
    minHeight: 44,
    minWidth: 44,
    alignSelf: 'flex-end',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
