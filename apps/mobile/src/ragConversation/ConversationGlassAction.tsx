import { useContext, useLayoutEffect, useRef } from 'react';
import { conversationBoundary } from './conversationFinalizationDiagnostics';
import {
  Platform,
  Pressable,
  View,
  StyleSheet,
  TurboModuleRegistry,
  findNodeHandle,
  requireNativeComponent,
  type ViewProps,
  type ColorValue,
} from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { appRadii } from '../layout/appRadii';
import { appColors } from '../layout/appColors';
import { styles } from './ConversationScreen.styles';
import TypedNativeComposer, {
  Commands,
} from './OrotTypedConversationComposerNativeComponent';
import {
  adaptMountedNativeLiteratureLifecycle,
  type NativeMountedLiteratureLifecycle,
} from './mountedNativeLiteratureLifecycle';
import type { NativeLiteratureReceiver } from './sceneNativeLiteratureDispatch';
import { OverviewComposerOmitsFooter } from './ConversationOverviewContent';

interface NativeProps extends ViewProps {
  busy: boolean;
  disabled: boolean;
  actionLabel: string;
  actionTestID: string;
  sendBackgroundColor?: ColorValue;
  sendForegroundColor?: ColorValue;
  onComposerPress: () => void;
}
const NativeGlassAction =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeProps>('ComposerGlassActionView')
    : null;
const webStyles = StyleSheet.create({
  sendPosition: { position: 'absolute', right: 0, bottom: 0 },
  sendBacking: {
    width: 32,
    height: 32,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.primaryAction,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

/** UIKit owns the trailing action target while the field bridge supplies its single material surface. */
export function ConversationGlassAction({
  busy,
  disabled,
  label,
  onPress,
  admittedTypedDraft,
  typedEntryDraft,
  typedGraphBusy = false,
  receiveNativeLiterature,
}: {
  busy: boolean;
  disabled: boolean;
  label: string;
  onPress: () => void;
  /** Supplied only by the exact explicit public-literature route. */
  admittedTypedDraft?: string;
  typedEntryDraft?: string;
  typedGraphBusy?: boolean;
  receiveNativeLiterature?: NativeLiteratureReceiver;
}) {
  const overviewDock = useContext(OverviewComposerOmitsFooter);
  // Send, steering, and Stop share the same backing when this dock uses one.
  const showActionBacking = overviewDock;
  const testID = busy ? 'rag-conversation-cancel' : 'rag-conversation-send';
  const press = () => {
    if (disabled) return;
    if (busy) conversationBoundary('stop_js', 'started');
    onPress();
  };
  const nativePeer =
    useRef<React.ComponentRef<typeof TypedNativeComposer>>(null);
  const nativeCapability =
    Platform.OS === 'ios' &&
    typedEntryDraft !== undefined &&
    receiveNativeLiterature
      ? TurboModuleRegistry.get<
          import('react-native').TurboModule & {
            isReceiverInstalled(): boolean;
            registerMountedReceiver?(
              hostTag: number,
              receive: (native: NativeMountedLiteratureLifecycle) => void,
            ): (() => void) | undefined;
          }
        >('OrotTypedConversationComposerCapability')
      : null;
  const useTypedPeer = Boolean(
    typedEntryDraft !== undefined &&
    nativeCapability?.isReceiverInstalled() &&
    nativeCapability.registerMountedReceiver,
  );
  useLayoutEffect(() => {
    const peer = nativePeer.current;
    if (!useTypedPeer || !peer || !receiveNativeLiterature) return;
    const tag = findNodeHandle(peer);
    if (tag == null) return;
    const remove = nativeCapability?.registerMountedReceiver?.(tag, native => {
      const mountedPress = adaptMountedNativeLiteratureLifecycle(native);
      receiveNativeLiterature(mountedPress).catch(() => mountedPress.retire());
    });
    if (!remove) return;
    Commands.connectSubmission(peer);
    return remove;
  }, [nativeCapability, receiveNativeLiterature, useTypedPeer]);

  if (useTypedPeer)
    return (
      <TypedNativeComposer
        ref={nativePeer}
        busy={busy}
        disabled={disabled}
        draft={typedEntryDraft ?? ''}
        typedDraftEligible={admittedTypedDraft !== undefined}
        graphBusy={typedGraphBusy}
        actionLabel={label}
        actionTestID={testID}
        sendBackgroundColor={
          showActionBacking ? appColors.primaryAction : undefined
        }
        sendForegroundColor={
          showActionBacking ? appColors.onPrimary : undefined
        }
        accessible={false}
        onStockComposerPress={press}
        style={StyleSheet.absoluteFill}
        testID={testID}
      />
    );

  const glyph = (
    <AppSymbol
      name={busy ? 'stop.fill' : 'arrow.up'}
      color={showActionBacking ? appColors.onPrimary : appColors.text}
    />
  );
  return NativeGlassAction ? (
    <NativeGlassAction
      busy={busy}
      disabled={disabled}
      actionLabel={label}
      actionTestID={testID}
      sendBackgroundColor={
        showActionBacking ? appColors.primaryAction : undefined
      }
      sendForegroundColor={showActionBacking ? appColors.onPrimary : undefined}
      // Only UIKit's 44pt UIButton is an accessibility action; this host spans the input material too.
      accessible={false}
      onComposerPress={press}
      style={StyleSheet.absoluteFill}
      testID={testID}
    />
  ) : (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ busy, disabled }}
        disabled={disabled}
        onPress={press}
        style={[
          styles.send,
          webStyles.sendPosition,
          disabled && styles.disabled,
        ]}
        testID={testID}
      >
        {/* The fallback uses the shared compact glyph size while its press target stays 44pt. */}
        {showActionBacking ? (
          <View pointerEvents="none" style={webStyles.sendBacking}>
            {glyph}
          </View>
        ) : (
          glyph
        )}
      </Pressable>
    </View>
  );
}
