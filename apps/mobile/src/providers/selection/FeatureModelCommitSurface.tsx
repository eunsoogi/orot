import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { providerCatalogContentInset } from '../../layout/providerSettingsPresentation';
import { t } from '../../i18n';

type Commit = Readonly<{
  label: string;
  testID: string;
  blocked: boolean;
  busy: boolean;
  reason?: string | null;
  onSave: () => void | Promise<unknown>;
  onCancel: () => void;
}>;

type Registration = { readonly token: symbol; readonly action: Commit };
type Publish = (entry: Registration) => () => void;
const Host = createContext<Publish | null>(null);
const Visible = createContext<Commit | undefined>(undefined);

/** Compact feature settings own one measured-in-flow commit surface, outside
 * scrolling and independent of native navigation dock capacity. */
export function FeatureModelCommitHost({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [entry, setEntry] = useState<Registration>();
  const publish = useCallback<Publish>(next => {
    setEntry(next);
    return () =>
      setEntry(current =>
        current?.token === next.token ? undefined : current,
      );
  }, []);
  return (
    <Host.Provider value={publish}>
      <Visible.Provider value={entry?.action}>{children}</Visible.Provider>
    </Host.Provider>
  );
}

export function useFeatureModelCommit(action: Commit | undefined) {
  const publish = useContext(Host);
  const current = useRef(action);
  current.current = action;
  const { label, testID, blocked, busy, reason } = action ?? {};
  useLayoutEffect(() => {
    if (!publish || !label || !testID) return;
    let alive = true;
    const retire = publish({
      token: Symbol(testID),
      action: {
        label,
        testID,
        blocked: Boolean(blocked),
        busy: Boolean(busy),
        reason,
        onSave: () => {
          const next = current.current;
          if (alive && next && !next.blocked && !next.busy)
            return next.onSave();
        },
        onCancel: () => {
          if (alive && current.current && !current.current.busy)
            current.current.onCancel();
        },
      },
    });
    return () => {
      alive = false;
      retire();
    };
  }, [publish, label, testID, blocked, busy, reason]);
  return publish !== null;
}

export function FeatureModelCommitSurface() {
  const action = useContext(Visible);
  if (!action) return null;
  return (
    <View style={styles.footer} testID="feature-model-commit">
      {action.reason ? (
        <AppText accessibilityRole="status" style={styles.message}>
          {action.reason}
        </AppText>
      ) : null}
      <View style={styles.controls}>
        <AppButton
          style={styles.button}
          title={t('provider.selection.cancel')}
          testID="provider-selection-cancel"
          variant="neutral"
          disabled={action.busy}
          onPress={action.onCancel}
        />
        <AppButton
          style={styles.button}
          title={action.label}
          testID={action.testID}
          disabled={action.blocked}
          busy={action.busy}
          onPress={action.onSave}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: {
    backgroundColor: appColors.surface,
    paddingHorizontal: providerCatalogContentInset,
    paddingVertical: appSpacing.sm,
    gap: appSpacing.sm,
  },
  message: { color: appColors.secondary },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  button: { flexGrow: 1, minWidth: 112 },
});
