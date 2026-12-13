import { MEAL_LIMITS, normalizeFoodName } from '@orot/domain';
import {
  type ComponentRef,
  useEffect,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appTypography } from '../layout/appTypography';
import {
  mealFoodEnergyLabel,
  mealFoodServingLabel,
  mealFoodSourceLabel,
} from './mealFoodDisplay';
import type { MealFoodFilter, MealFoodSearchResult } from './mealFoodSearch';
import { mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';

const filters: MealFoodFilter[] = ['all', 'custom', 'dish', 'processed', 'raw'];

type Answer = {
  query: string;
  filter: MealFoodFilter;
  attempt: number;
  results: MealFoodSearchResult[] | null;
};

export function MealFoodSearchPanel({
  disabled,
  inputRef,
  onChoose,
  onNameOnly,
  onDirect,
  onSources,
  onCustomEdit,
  inline,
  afterInput,
  showUtilities,
}: {
  disabled: boolean;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
  inline?: boolean;
  afterInput?: ReactNode;
  showUtilities?: boolean;
  onChoose(result: MealFoodSearchResult): void;
  onNameOnly(name: string): void;
  onDirect(name: string): void;
  onSources?(): void;
  onCustomEdit(result: Extract<MealFoodSearchResult, { kind: 'custom' }>): void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MealFoodFilter>('all');
  const [answer, setAnswer] = useState<Answer>();
  const [attempt, setAttempt] = useState(0);
  const nonEmpty = normalizeFoodName(query) !== '';
  const current =
    nonEmpty &&
    answer?.query === query &&
    answer.filter === filter &&
    answer.attempt === attempt
      ? answer
      : undefined;

  useEffect(() => {
    if (!nonEmpty) return;
    let active = true;
    // Ignore an out-of-order response after a filter change, another keystroke, or dismissal.
    Promise.resolve()
      .then(() => {
        const { searchLocalMealFoods } =
          require('./localMealFoodSearch') as typeof import('./localMealFoodSearch');
        return searchLocalMealFoods(query, filter);
      })
      .then(
        results => {
          if (active) setAnswer({ query, filter, attempt, results });
        },
        () => {
          if (active) setAnswer({ query, filter, attempt, results: null });
        },
      );
    return () => {
      active = false;
    };
  }, [query, filter, attempt, nonEmpty]);

  return (
    <>
      {!inline && (
        <Text accessibilityRole="header" style={appTypography.title3}>
          {t('diet.food.search')}
        </Text>
      )}
      <TextInput
        accessibilityLabel={t('diet.food.search')}
        clearButtonMode={inline ? 'while-editing' : 'never'}
        editable={!disabled}
        maxLength={MEAL_LIMITS.menuNameLength}
        onChangeText={setQuery}
        placeholder={t('diet.food.query')}
        placeholderTextColor={appColors.secondary}
        ref={inputRef}
        style={[
          styles.input,
          inline && { backgroundColor: appColors.background },
        ]}
        testID="diet-food-search-input"
        value={query}
      />
      {afterInput}
      {(!inline || nonEmpty) && (
        <View style={styles.wrap}>
          {filters.map(value => (
            <AppButton
              key={value}
              disabled={disabled}
              accessibilityState={{ selected: filter === value }}
              onPress={() => setFilter(value)}
              title={t(`diet.food.filter.${value}`)}
              variant={filter === value ? 'primary' : 'secondary'}
            />
          ))}
        </View>
      )}
      {nonEmpty && current === undefined ? (
        <Text style={styles.secondary}>{t('diet.food.searching')}</Text>
      ) : null}
      {current?.results === null ? (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {t('diet.food.searchFailed')}
          </Text>
          <AppButton
            disabled={disabled}
            onPress={() => setAttempt(value => value + 1)}
            title={t('diet.retry')}
            variant="secondary"
          />
        </>
      ) : null}
      {current?.results?.length === 0 ? (
        <Text style={styles.secondary}>{t('diet.food.empty')}</Text>
      ) : null}
      {current?.results?.map(result => {
        const item = mealFoodSnapshot(result);
        const manufacturer =
          result.kind === 'public' ? result.food.manufacturer : null;
        const key =
          result.kind === 'public'
            ? `${result.food.kind}-${result.food.code}`
            : result.food.id;
        return (
          <View key={`${result.kind}-${key}`}>
            <Pressable
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => onChoose(result)}
              style={styles.result}
            >
              <Text style={appTypography.body}>
                {result.food.name}
                {manufacturer ? ` (${manufacturer})` : ''}
              </Text>
              <Text
                style={styles.secondary}
              >{`${mealFoodServingLabel(item)} · ${mealFoodEnergyLabel(item)} · ${mealFoodSourceLabel(item.nutritionSource)}`}</Text>
            </Pressable>
            {result.kind === 'custom' ? (
              <AppButton
                disabled={disabled}
                onPress={() => onCustomEdit(result)}
                title={t('diet.food.editCustom')}
                variant="text"
              />
            ) : null}
          </View>
        );
      })}
      {nonEmpty ? (
        <AppButton
          disabled={disabled}
          onPress={() => onNameOnly(query.trim())}
          title={t('diet.food.addAsNamed', { name: query.trim() })}
          variant="secondary"
        />
      ) : null}
      {(!inline || showUtilities) && (
        <>
          <AppButton
            disabled={disabled}
            onPress={() => onDirect(query.trim())}
            title={t('diet.food.direct')}
            variant="secondary"
          />
          {onSources ? (
            <AppButton
              disabled={disabled}
              onPress={onSources}
              title={t('diet.food.sources')}
              variant="text"
            />
          ) : null}
        </>
      )}
    </>
  );
}
