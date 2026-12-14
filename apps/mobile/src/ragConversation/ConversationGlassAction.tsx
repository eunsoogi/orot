import { useContext } from 'react';
import { conversationBoundary } from './conversationFinalizationDiagnostics';
import {
  Platform,
  Pressable,
  View,
  StyleSheet,
  requireNativeComponent,
  type ViewProps,
  type ColorValue,
} from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { appRadii } from '../layout/appRadii';
import { appColors } from '../layout/appColors';
import { styles } from './ConversationScreen.styles';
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
}: {
  busy: boolean;
  disabled: boolean;
  label: string;
  onPress: () => void;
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
