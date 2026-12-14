import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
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
  const [pickingPeople, setPickingPeople] = useState(false);
  return (
    <>
      <View style={portionStyles.shareGroup}>
        <Text accessibilityRole="header" style={appTypography.subheadStrong}>
          {t('diet.food.shareGroup')}
        </Text>
        <View style={portionStyles.units}>
          {[1, 2, 3].map(count => (
            <AppButton
              key={count}
              title={
                count === 1
                  ? t('diet.food.eatAlone')
                  : t('diet.food.peopleCount', { people: count })
              }
              accessibilityState={{ selected: people === count }}
              disabled={saving}
              onPress={() => changePeople(count)}
              size="compact"
              variant={people === count ? 'primary' : 'secondary'}
            />
          ))}
          <AppButton
            title={
              people > 3
                ? t('diet.food.peopleCount', { people })
                : t('diet.food.customPeople')
            }
            accessibilityLabel={t('diet.detail.partyCustom')}
            accessibilityState={{ selected: people > 3 }}
            disabled={saving}
            onPress={() => setPickingPeople(true)}
            size="compact"
            variant={people > 3 ? 'primary' : 'secondary'}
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
