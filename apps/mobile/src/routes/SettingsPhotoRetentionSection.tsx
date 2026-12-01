import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, Switch } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { resolvePhotoRetentionReviewOwner } from '../ragConversation/resolvePhotoRetentionReviewOwner';
import { conversationPhotoRetentionReview as review } from '../storage/conversationPhotoRetentionReview';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import {
  SettingsMemoryControl,
  settingsMemorySwitchStyle,
} from './SettingsMemoryControl';

const testID = 'settings-photo-retention';

/** The logical route and its protected foreground admission both own the
 * confirmation. A retained screen must not settle an old alert after return. */
export function SettingsPhotoRetentionSection({
  ownership,
}: {
  readonly ownership: NavigationRouteOwnership;
}) {
  const [state, setState] = useState<
    'checking' | 'off' | 'on' | 'unavailable' | 'ineligible' | 'error'
  >('checking');
  const toggle = useRef<(enabled: boolean) => void>(() => {});
  const revoke = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    let active = true;
    let session: AbortController | undefined;
    let stopOwner: (() => void) | undefined;
    const retire = () => {
      session?.abort();
      session = undefined;
      stopOwner?.();
      stopOwner = undefined;
      toggle.current = () => {};
      revoke.current = () => {};
    };
    const protection = createNativeProtectedDataWitness();
    const refresh = async () => {
      retire();
      if (!active || !ownership.isCurrent()) return;
      const controller = new AbortController();
      session = controller;
      const current = () =>
        active &&
        ownership.isCurrent() &&
        !controller.signal.aborted &&
        protection?.isForeground() === true;
      setState('checking');
      try {
        if (!current() || !(await protection?.confirmAvailable())) {
          if (session === controller) setState('unavailable');
          return;
        }
        if (!current()) return;
        // Revocation belongs to this device and remains available after an
        // account or model loses the ability to approve a new review.
        revoke.current = () => {
          if (!current()) return;
          revoke.current = () => {};
          setState('checking');
          review.revoke().then(refresh, () => {
            if (current()) {
              setState('error');
              refresh();
            }
          });
        };
        const owner = await resolvePhotoRetentionReviewOwner(controller.signal);
        if (!current()) return;
        if (!owner?.current()) {
          setState('ineligible');
          return;
        }
        stopOwner = owner.subscribe(() => {
          refresh();
        });
        const scoped = {
          identity: owner.identity,
          current: () => current() && owner.current(),
        };
        const enabled = await review.read(scoped);
        if (!scoped.current()) return;
        setState(enabled ? 'on' : 'off');
        let pending = false;
        const save = async (next: boolean) => {
          if (pending || !scoped.current()) return;
          pending = true;
          setState('checking');
          try {
            const saved = await (next
              ? review.approve(scoped)
              : review.revoke());
            if (!scoped.current()) return;
            if (saved) await refresh();
            else setState('error');
          } catch {
            if (scoped.current()) setState('error');
          } finally {
            pending = false;
          }
        };
        toggle.current = next => {
          if (!scoped.current() || pending) return;
          if (!next) {
            save(false);
            return;
          }
          Alert.alert(
            t('ragConversation.photo.localRetentionTitle'),
            t('ragConversation.photo.localRetentionDisclosure'),
            [
              {
                text: t('ragConversation.photo.localRetentionCancel'),
                style: 'cancel',
              },
              {
                text: t('ragConversation.photo.localRetentionAllow'),
                onPress: () => {
                  save(true);
                },
              },
            ],
          );
        };
      } catch {
        if (current()) setState('error');
      }
    };
    const stopRoute = ownership.subscribe(() => {
      refresh();
    });
    const stopProtection = protection?.subscribeToLoss(() => {
      retire();
      if (ownership.isCurrent()) setState('unavailable');
    });
    const foreground = AppState.addEventListener('change', phase => {
      if (phase === 'active') refresh();
    });
    refresh();
    return () => {
      active = false;
      retire();
      stopRoute();
      stopProtection?.();
      foreground.remove();
    };
  }, [ownership]);

  const available = state === 'on' || state === 'off';
  const title = t('ragConversation.photo.localRetentionTitle');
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
            onValueChange={value => toggle.current(value)}
          />
        ) : undefined
      }
    >
      {state === 'unavailable' ||
      state === 'ineligible' ||
      state === 'error' ? (
        <AppText accessibilityLiveRegion="polite">
          {t(
            state === 'error'
              ? 'ragConversation.photo.localRetentionError'
              : 'ragConversation.photo.localRetentionUnavailable',
          )}
        </AppText>
      ) : null}
      {state === 'ineligible' || state === 'error' ? (
        <Pressable accessibilityRole="button" onPress={() => revoke.current()}>
          <AppText>{t('ragConversation.photo.localRetentionRevoke')}</AppText>
        </Pressable>
      ) : null}
    </SettingsMemoryControl>
  );
}
