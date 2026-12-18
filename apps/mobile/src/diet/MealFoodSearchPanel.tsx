import { MEAL_LIMITS, normalizeFoodName } from '@orot/domain';
import {
  type ComponentRef,
  useEffect,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { PillTextInput } from '../layout/PillTextInput';
import { SectionGlassSelector } from '../layout/SectionGlassSelector';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appTypography } from '../layout/appTypography';
import { mealFoodEnergyLabel, mealFoodServingLabel } from './mealFoodDisplay';
import type { MealFoodFilter, MealFoodSearchResult } from './mealFoodSearch';
import {
  hasLinkableMealFoodNutrition,
  mealFoodSnapshot,
} from './mealFoodSnapshot';
import { mealFoodSearchStyles as searchStyles } from './mealFoodSearchStyles';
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
  hideTitle = false,
  initialQuery,
  inputRef,
  onChoose,
  onNameOnly,
  onDirect,
  onCustomEdit,
  inline,
  afterInput,
  showUtilities,
}: {
  disabled: boolean;
  hideTitle?: boolean;
  initialQuery?: string;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
  inline?: boolean;
  afterInput?: ReactNode;
  showUtilities?: boolean;
  onChoose(result: MealFoodSearchResult): void;
  onNameOnly(name: string): void;
  onDirect(name: string): void;
  onCustomEdit(result: Extract<MealFoodSearchResult, { kind: 'custom' }>): void;
}) {
  const linking = initialQuery !== undefined;
  const [query, setQuery] = useState(initialQuery ?? '');
  const [filter, setFilter] = useState<MealFoodFilter>(
    linking ? 'dish' : 'all',
  );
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
    // Cancel superseded keyword reads before they can start more catalog probes.
    const request = new AbortController();
    Promise.resolve()
      .then(() => {
        if (request.signal.aborted) return [];
        const { searchLocalMealFoods } =
          require('./localMealFoodSearch') as typeof import('./localMealFoodSearch');
        return searchLocalMealFoods(query, filter, request.signal);
      })
      .then(
        results => {
          if (!request.signal.aborted)
            setAnswer({
              query,
              filter,
              attempt,
              results: linking
                ? results.filter(result =>
                    hasLinkableMealFoodNutrition(mealFoodSnapshot(result)),
                  )
                : results,
            });
        },
        () => {
          if (!request.signal.aborted)
            setAnswer({ query, filter, attempt, results: null });
        },
      );
    return () => request.abort();
  }, [query, filter, attempt, nonEmpty, linking]);
  return (
    <>
      {!inline && !hideTitle && (
        <Text accessibilityRole="header" style={appTypography.title3}>
          {t('diet.food.search')}
        </Text>
      )}
      <PillTextInput
        containerTestID="diet-food-search-field"
        leading={
          <AppSymbol
            name="magnifyingglass"
            size={16}
            color={appColors.secondary}
          />
        }
        accessibilityLabel={t('diet.food.search')}
        clearButtonMode="while-editing"
        editable={!disabled}
        maxLength={MEAL_LIMITS.menuNameLength}
        onChangeText={setQuery}
        placeholder={t('diet.food.query')}
        placeholderTextColor={appColors.secondary}
        inputRef={inputRef}
        testID="diet-food-search-input"
        value={query}
      />
      {afterInput}
      {(!inline || nonEmpty) && (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          testID="diet-food-search-filters"
        >
          <SectionGlassSelector
            disabled={disabled}
            glassTestID="diet-food-filter-glass"
            layout="intrinsic"
            onSelect={setFilter}
            optionTestID={id => `diet-food-filter-${id}`}
            options={filters.map(id => ({
              id,
              title: t(`diet.food.filter.${id}`),
            }))}
            selected={filter}
          />
        </ScrollView>
      )}
      {!inline && !nonEmpty ? (
        <Text style={styles.secondary}>{t('diet.food.searchStartHint')}</Text>
      ) : null}
      {!linking && (nonEmpty || !inline || showUtilities) ? (
        <View
          style={searchStyles.alternatives}
          testID="diet-food-alternative-actions"
        >
          {!inline ? (
            <Text style={styles.secondary}>
              {t('diet.food.manualAlternative')}
            </Text>
          ) : null}
          <View style={searchStyles.filters}>
            {nonEmpty ? (
              <AppButton
                disabled={disabled}
                onPress={() => onNameOnly(query.trim())}
                size="compact"
                title={t('diet.food.addAsNamed', { name: query.trim() })}
                variant="text"
              />
            ) : null}
            {!inline || showUtilities ? (
              <AppButton
                disabled={disabled}
                onPress={() => onDirect(query.trim())}
                size="compact"
                testID="diet-food-search-direct"
                title={t('diet.food.direct')}
                variant="secondary"
              />
            ) : null}
          </View>
        </View>
      ) : null}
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
              style={({ pressed }) => [
                searchStyles.result,
                pressed && searchStyles.pressed,
              ]}
            >
              <Text style={appTypography.subheadStrong}>
                {result.food.name}
                {manufacturer ? ` (${manufacturer})` : ''}
              </Text>
              <Text
                style={styles.secondary}
              >{`${mealFoodServingLabel(item)} ${mealFoodEnergyLabel(item)}`}</Text>
            </Pressable>
            {result.kind === 'custom' && !linking ? (
              <AppButton
                disabled={disabled}
                onPress={() => onCustomEdit(result)}
                title={t('diet.food.editCustom')}
                variant="text"
                size="compact"
              />
            ) : null}
          </View>
        );
      })}
    </>
  );
}
