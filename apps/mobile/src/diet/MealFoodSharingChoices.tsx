import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { MealFoodPortionChoice } from './MealFoodPortionChoice';
import { AppText as Text } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { MealPartyPicker } from './MealPartyPicker';
import { portionStyles } from './mealFoodPortionStyles';

export function MealFoodSharingChoices({
  people,
  saving,
  changePeople,
}: {
  people: number;
  saving: boolean;
  changePeople(count: number): void;
}) {
  const { fontScale } = useWindowDimensions();
  const choiceStyle = [
    portionStyles.choice,
    portionStyles.measuredChoice,
    fontScale >= 1.5 && portionStyles.largeChoice,
  ];
  const [pickingPeople, setPickingPeople] = useState(false);
  return (
    <>
      <View style={portionStyles.card} testID="diet-food-sharing-card">
        <Text accessibilityRole="header" style={appTypography.headline}>
          {t('diet.food.shareGroup')}
        </Text>
        <View style={portionStyles.presets}>
          {[1, 2, 3].map(count => (
            <MealFoodPortionChoice
              key={count}
              label={
                count === 1
                  ? t('diet.food.eatAlone')
                  : t('diet.food.peopleCount', { people: count })
              }
              selected={people === count}
              disabled={saving}
              onPress={() => changePeople(count)}
              variant="sharing"
              style={choiceStyle}
            />
          ))}
          <MealFoodPortionChoice
            label={
              people > 3
                ? t('diet.food.peopleCount', { people })
                : t('diet.food.customPeople')
            }
            accessibilityLabel={t('diet.detail.partyCustom')}
            selected={people > 3}
            disabled={saving}
            onPress={() => setPickingPeople(true)}
            variant="sharing"
            style={choiceStyle}
          />
        </View>
      </View>
      {pickingPeople ? (
        <MealPartyPicker
          party={people}
          onCancel={() => setPickingPeople(false)}
          onConfirm={count => {
            setPickingPeople(false);
            if (count !== null && !saving) changePeople(count);
          }}
        />
      ) : null}
    </>
  );
}
