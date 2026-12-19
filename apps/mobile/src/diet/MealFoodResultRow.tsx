import { Pressable, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { mealFoodEnergyLabel, mealFoodServingLabel } from './mealFoodDisplay';
import type { MealFoodSearchResult } from './mealFoodSearch';
import { mealFoodSearchStyles as searchStyles } from './mealFoodSearchStyles';
import { mealFoodSnapshot } from './mealFoodSnapshot';
import { mealFoodStyles as styles } from './mealFoodStyles';

function displayedTitle(name: string, company: string | null): string {
  if (!company) return name;
  const title = name.trimEnd();
  const suffix = `(${company})`;
  // The catalog title remains the value selected and stored. Only remove its
  // final display duplicate; parentheses can also carry a size or variant.
  return title.endsWith(suffix)
    ? title.slice(0, -suffix.length).trimEnd() || name
    : name;
}

export function MealFoodResultRow({
  result,
  disabled,
  onChoose,
}: {
  readonly result: MealFoodSearchResult;
  readonly disabled: boolean;
  readonly onChoose: (result: MealFoodSearchResult) => void;
}) {
  const item = mealFoodSnapshot(result);
  const company =
    result.kind === 'public' ? result.food.manufacturer?.trim() || null : null;
  const title = displayedTitle(result.food.name, company);
  const serving = mealFoodServingLabel(item);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        company,
        serving,
        mealFoodEnergyLabel(item, true),
      ]
        .filter(Boolean)
        .join(', ')}
      disabled={disabled}
      onPress={() => onChoose(result)}
      style={({ pressed }) => [
        searchStyles.result,
        pressed && searchStyles.pressed,
      ]}
    >
      <Text style={appTypography.subheadStrong}>{title}</Text>
      {company && <Text style={styles.secondary}>{company}</Text>}
      <View style={searchStyles.resultValues}>
        <Text style={styles.secondary}>{serving}</Text>
        <Text style={styles.secondary}>{mealFoodEnergyLabel(item)}</Text>
      </View>
    </Pressable>
  );
}
