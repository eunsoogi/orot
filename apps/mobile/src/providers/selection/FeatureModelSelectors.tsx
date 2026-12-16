import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { settingsListSurface } from '../../routes/settingsListColors';
import { SettingsListRowFrame } from '../../routes/SettingsListRowFrame';
import { ProviderModelChoiceRow } from './ProviderModelChoiceRow';

type Choice = Readonly<{ id: string; label: string; disabled?: boolean }>;
type Field = 'provider' | 'model';

/** A provider is a filter until the user chooses and confirms an actual model. */
export function FeatureModelSelectors({
  testID,
  provider,
  model,
  providers,
  models,
  disabled,
  active = true,
  onProvider,
  onModel,
  onEngage,
  catalogAction,
}: {
  readonly testID: string;
  readonly provider?: Choice;
  readonly model?: Choice;
  readonly providers: readonly Choice[];
  readonly models: readonly Choice[];
  readonly disabled?: boolean;
  readonly active?: boolean;
  readonly onProvider: (id: string) => void;
  readonly onModel: (id: string) => void;
  readonly onEngage: () => void;
  readonly catalogAction?: ReactNode;
}) {
  const [expanded, setExpanded] = useState<Field>();
  useEffect(() => {
    if (disabled || !active) setExpanded(undefined);
  }, [disabled, active]);
  const row = (
    field: Field,
    selected: Choice | undefined,
    options: readonly Choice[],
    select: (id: string) => void,
  ) => {
    const label = t(
      field === 'provider'
        ? 'modelSettings.featureProvider'
        : 'modelSettings.featureModel',
    );
    const value = selected?.label ?? t('modelSettings.featureNotSelected');
    const canExpand =
      options.length > 0 || (field === 'model' && Boolean(catalogAction));
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityValue={{ text: value }}
          accessibilityState={{
            disabled: disabled || !canExpand,
            expanded: expanded === field,
          }}
          disabled={disabled || !canExpand}
          style={styles.row}
          testID={testID + '-' + field}
          onPress={() => {
            onEngage();
            setExpanded(current => (current === field ? undefined : field));
          }}
        >
          <SettingsListRowFrame last={field === 'model'}>
            <AppText style={styles.label}>{label}</AppText>
            <AppText style={styles.value}>{value}</AppText>
            <AppSymbol
              name="chevron.up.chevron.down"
              size={12}
              color={appColors.secondary}
            />
          </SettingsListRowFrame>
        </Pressable>
        {!disabled && expanded === field ? (
          <View
            style={styles.choices}
            testID={testID + '-' + field + '-choices'}
          >
            {options.map((option, index) => (
              <ProviderModelChoiceRow
                key={option.id}
                title={option.label}
                testID={testID + '-' + field + '-choice-' + index}
                selected={selected?.id === option.id}
                disabled={option.disabled === true}
                onPress={() => {
                  setExpanded(undefined);
                  select(option.id);
                }}
              />
            ))}
            {field === 'model' ? catalogAction : null}
          </View>
        ) : null}
      </View>
    );
  };
  return (
    <View style={settingsListSurface} testID={testID}>
      {row('provider', provider, providers, onProvider)}
      {row('model', model, models, onModel)}
    </View>
  );
}

export function FeatureModelGroup({
  title,
  children,
  testID,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly testID: string;
}) {
  return (
    <View style={styles.group} testID={testID}>
      <AppText accessibilityRole="header" style={appTypography.title3}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  row: { paddingHorizontal: appSpacing.lg },
  label: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  value: {
    flexShrink: 1,
    minWidth: 0,
    color: appColors.text,
    textAlign: 'right',
  },
  choices: {
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.lg,
    paddingBottom: appSpacing.md,
  },
});
