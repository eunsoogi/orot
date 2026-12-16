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
import { CompactSelectOption } from '../../layout/CompactSelectOption';

type Choice = Readonly<{ id: string; label: string; disabled?: boolean }>;
type Field = 'provider' | 'model' | 'tool';
type ModelField = Readonly<{
  selected?: Choice;
  options: readonly Choice[];
  onSelect(id: string): void;
  disabled?: boolean;
}>;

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
  tool,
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
  readonly tool?: ModelField;
}) {
  const [expanded, setExpanded] = useState<Field>();
  useEffect(() => {
    if (disabled || !active || (expanded === 'tool' && tool?.disabled))
      setExpanded(undefined);
  }, [disabled, active, expanded, tool?.disabled]);
  const row = (
    field: Field,
    selected: Choice | undefined,
    options: readonly Choice[],
    select: (id: string) => void,
    fieldDisabled = false,
  ) => {
    const label = t(
      field === 'provider'
        ? 'modelSettings.featureProvider'
        : field === 'tool'
          ? 'modelSettings.liveResponsesTitle'
          : 'modelSettings.featureModel',
    );
    const value = selected?.label ?? t('modelSettings.featureNotSelected');
    const canExpand =
      options.length > 0 || (field === 'model' && Boolean(catalogAction));
    const blocked = disabled || fieldDisabled || !canExpand;
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityValue={{ text: value }}
          accessibilityState={{
            disabled: blocked,
            expanded: expanded === field,
          }}
          disabled={blocked}
          style={styles.row}
          testID={testID + '-' + field}
          onPress={() => {
            onEngage();
            setExpanded(current => (current === field ? undefined : field));
          }}
        >
          <SettingsListRowFrame last={field === (tool ? 'tool' : 'model')}>
            <AppText style={styles.label}>{label}</AppText>
            <AppText style={styles.value}>{value}</AppText>
            <AppSymbol
              name="chevron.up.chevron.down"
              size={12}
              color={appColors.secondary}
            />
          </SettingsListRowFrame>
        </Pressable>
        {active && !blocked && expanded === field ? (
          <View
            style={styles.choices}
            testID={testID + '-' + field + '-choices'}
          >
            <View accessibilityRole="radiogroup">
              {options.map((option, index) => (
                <CompactSelectOption
                  key={option.id}
                  label={option.label}
                  testID={testID + '-' + field + '-choice-' + index}
                  selected={selected?.id === option.id}
                  disabled={option.disabled === true}
                  onPress={() => {
                    setExpanded(undefined);
                    select(option.id);
                  }}
                />
              ))}
            </View>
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
      {tool
        ? row('tool', tool.selected, tool.options, tool.onSelect, tool.disabled)
        : null}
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
    paddingHorizontal: appSpacing.lg,
    paddingBottom: appSpacing.md,
  },
});
