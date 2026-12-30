import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { AppText as Text } from '../layout/AppText';
import { providerCatalogContentInset } from '../layout/providerSettingsPresentation';
import { loadLiveResponsesSettings } from './liveResponsesSettings';
import {
  captureLiveResponsesOwner,
  observeLiveResponsesSettings,
} from './liveResponsesSettingsState';

/** Says only that the saved tool settings could not be read. Consents are asked by saves. */
export function LiveToolsStatus({ revision }: { readonly revision: number }) {
  const [unavailable, setUnavailable] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const owner = captureLiveResponsesOwner();
    const refresh = () => {
      if (!active) return;
      active = false;
      setUnavailable(false);
      setReload(next => next + 1);
    };
    setUnavailable(false);
    loadLiveResponsesSettings(undefined, 'settings-presentation')
      .then(
        ({ kind }) => kind === 'unavailable',
        () => true,
      )
      .then(failed => {
        if (!active) return;
        stop = observeLiveResponsesSettings(() => true)(refresh, refresh);
        // A read that met a running write says nothing. It is read again after it.
        if (owner()) setUnavailable(failed);
        else if (captureLiveResponsesOwner()()) refresh();
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [revision, reload]);
  return unavailable ? (
    <View style={styles.group} testID="live-tools-status">
      <Text accessibilityRole="alert">
        {t('modelSettings.liveResponsesUnavailable')}
      </Text>
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  group: {
    paddingHorizontal: providerCatalogContentInset,
    paddingTop: appSpacing.sm,
    paddingBottom: providerCatalogContentInset,
  },
});
