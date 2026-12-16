import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { settingsListSurface } from '../../routes/settingsListColors';
import type { SystemSelectionChoice } from '../../layout/GlassIconButton';
import { FeatureModelSelectorRow } from './FeatureModelSelectorRow';

type Choice = SystemSelectionChoice;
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
  onProvider,
  onModel,
  onEngage,
  catalogAction,
  catalogStatus,
  details,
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
  readonly catalogStatus?: ReactNode;
  readonly details?: ReactNode;
  readonly tool?: ModelField;
}) {
  const orderedProviders = [...providers].sort((left, right) =>
    left.label.localeCompare(right.label, 'en', { sensitivity: 'base' }),
  );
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
    return (
      <FeatureModelSelectorRow
        testID={testID + '-' + field}
        label={label}
        value={value}
        selected={selected?.id}
        choices={options}
        disabled={disabled || fieldDisabled}
        last={field === (tool ? 'tool' : 'model') && !details}
        catalogAction={field === 'provider' ? catalogAction : undefined}
        onSelect={id => {
          onEngage();
          select(id);
        }}
      />
    );
  };
  return (
    <View style={settingsListSurface} testID={testID}>
      {row('provider', provider, orderedProviders, onProvider)}
      {row('model', model, models, onModel)}
      {tool
        ? row('tool', tool.selected, tool.options, tool.onSelect, tool.disabled)
        : null}
      {catalogStatus}
      {details}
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

const styles = StyleSheet.create({ group: { gap: appSpacing.xs } });
