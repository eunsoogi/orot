import { useLayoutEffect, useRef, useState } from 'react';
import {
  NativeModules,
  Platform,
  Pressable,
  requireNativeComponent,
  Switch,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { createConsentGeneration } from '../agent/execution/consentGeneration';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  SettingsMemoryControl,
  settingsMemorySwitchStyle,
} from './SettingsMemoryControl';

type Status =
  | 'checking'
  | 'on'
  | 'off'
  | 'unavailable'
  | 'ineligible'
  | 'revoked'
  | 'error';
type NativeAnchorProps = ViewProps & {
  routeToken: string;
  onAnchorReady: (event: NativeSyntheticEvent<{ token: string }>) => void;
};
const Anchor =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeAnchorProps>('OwnedPhotoSettingsAnchor')
    : null;
const anchorStyle = { width: 1, height: 1 } as const;
const testID = 'settings-photo-retention';
function native() {
  return NativeModules.OwnedColdPhotoDisplayModule as
    | undefined
    | {
        photoRetentionSettingsState?(token: string): Promise<unknown>;
        confirmPhotoRetentionSettings?(token: string): Promise<boolean>;
        revokePhotoRetentionSettings?(token: string): Promise<boolean>;
        retirePhotoRetentionSettings?(token: string): unknown;
      };
}

/** Only native sealed readback may display ON. Route loss retires the native
 * anchor before the previous Settings screen can settle a confirmation. */
export function SettingsPhotoRetentionSection({
  ownership,
}: {
  readonly ownership: NavigationRouteOwnership;
}) {
  const [token, setToken] = useState<string>();
  const [state, setState] = useState<Status>('checking');
  const owned = useRef<string | undefined>(undefined);
  const pending = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const retire = () => {
      const previous = owned.current;
      owned.current = undefined;
      pending.current = undefined;
      if (previous) native()?.retirePhotoRetentionSettings?.(previous);
    };
    const sync = () => {
      if (!ownership.isCurrent()) {
        retire();
        setToken(undefined);
      } else if (!owned.current) {
        try {
          if (!Anchor || !native()?.photoRetentionSettingsState)
            throw new Error('Missing native Settings owner.');
          owned.current = createConsentGeneration();
          setState('checking');
          setToken(owned.current);
        } catch {
          setState('unavailable');
        }
      }
    };
    const stop = ownership.subscribe(sync);
    sync();
    return () => {
      retire();
      stop();
    };
  }, [ownership]);

  const current = (candidate: string) =>
    owned.current === candidate && ownership.isCurrent();
  const read = async (candidate: string, revoked = false) => {
    if (!current(candidate)) return;
    try {
      const result = await native()?.photoRetentionSettingsState?.(candidate);
      if (current(candidate))
        setState(
          result === 'on' || result === 'off' || result === 'ineligible'
            ? result
            : revoked
              ? 'revoked'
              : 'unavailable',
        );
    } catch {
      if (current(candidate)) setState(revoked ? 'revoked' : 'error');
    }
  };
  const change = async (enable: boolean) => {
    const candidate = owned.current;
    if (!candidate || !current(candidate) || pending.current === candidate)
      return;
    pending.current = candidate;
    setState('checking');
    try {
      const bridge = native();
      const saved = await (enable
        ? bridge?.confirmPhotoRetentionSettings?.(candidate)
        : bridge?.revokePhotoRetentionSettings?.(candidate));
      if (!current(candidate)) return;
      if (saved || enable) await read(candidate, !enable && saved === true);
      else setState('error');
    } catch {
      if (current(candidate)) setState('error');
    } finally {
      if (pending.current === candidate) pending.current = undefined;
    }
  };

  const title = t('ragConversation.photo.localRetentionTitle');
  const available = state === 'on' || state === 'off';
  return (
    <SettingsMemoryControl
      title={title}
      description={[t('ragConversation.photo.localRetentionDisclosure')]}
      testID={testID}
      control={
        available ? (
          <Switch
            accessibilityLabel={title}
            style={settingsMemorySwitchStyle}
            testID={`${testID}-toggle`}
            value={state === 'on'}
            onValueChange={value => {
              change(value);
            }}
          />
        ) : undefined
      }
    >
      {Anchor && token ? (
        <Anchor
          routeToken={token}
          style={anchorStyle}
          pointerEvents="none"
          accessible={false}
          onAnchorReady={event => {
            read(event.nativeEvent.token);
          }}
        />
      ) : null}
      {state === 'unavailable' ||
      state === 'ineligible' ||
      state === 'revoked' ||
      state === 'error' ? (
        <AppText accessibilityLiveRegion="polite">
          {t(
            state === 'revoked'
              ? 'ragConversation.photo.localRetentionRevoked'
              : state === 'error'
                ? 'ragConversation.photo.localRetentionError'
                : 'ragConversation.photo.localRetentionUnavailable',
          )}
        </AppText>
      ) : null}
      {token &&
      (state === 'unavailable' ||
        state === 'ineligible' ||
        state === 'error') ? (
        <Pressable accessibilityRole="button" onPress={() => change(false)}>
          <AppText>{t('ragConversation.photo.localRetentionRevoke')}</AppText>
        </Pressable>
      ) : null}
    </SettingsMemoryControl>
  );
}
