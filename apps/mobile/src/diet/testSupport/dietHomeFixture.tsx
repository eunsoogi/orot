import { render } from '@testing-library/react-native';
import { DietHomeScreen } from './dietHomeScreen';
import { mealIdsFor } from '../dietRegistration';
import { DietProviders, type dietScreenFixture } from './dietScreenSupport';
import { preparedPhoto } from './dietTestSupport';

export function dietHomeFixture(
  current: () => Awaited<ReturnType<typeof dietScreenFixture>>,
) {
  async function saveMeal(
    capturedAt = '2026-12-07T03:34:10.000Z',
    digit = 'a',
  ) {
    const fixture = current();
    const photo = preparedPhoto(digit, capturedAt);
    fixture.store(photo.id);
    const drafts = [{ key: photo.id, photos: [photo] }];
    await fixture.repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      '2026-12-07T05:00:00.000Z',
    );
    return `meal-${photo.id}`;
  }

  function renderHome() {
    const fixture = current();
    return render(
      <DietProviders repository={fixture.repository} session={fixture.session}>
        <DietHomeScreen actions={fixture.actions} />
      </DietProviders>,
    );
  }
  return { saveMeal, renderHome };
}
