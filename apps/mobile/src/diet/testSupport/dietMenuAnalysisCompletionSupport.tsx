import '../../../test-support/mocks/safeArea';
import { render } from '@testing-library/react-native';
import { Text } from 'react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { useNavigationLeaveStateRegistration } from '../../navigation/useNavigationLeaveStateRegistration';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import { DietProviders } from './dietScreenSupport';
import { mealMenuPauseFixture } from './mealMenuPauseFixture';
import { type MealPhotoAdapter } from './mealPhotoAdapters';
import { cleanJpeg } from './mealMenuRecognitionTestSupport';

function DietRouteStub() {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return <Text testID="diet-route-stub">Diet</Text>;
}

/** Creates 6 saved meals where the 6th meal has 1 photo, matching a multi-meal batch. */
export async function setupSixMealsBatchFixture() {
  const f = await mealMenuPauseFixture();
  const mealIds: string[] = [];
  const photoMap = new Map<string, number>();
  let seq = 0;
  for (const [index, count] of [2, 1, 2, 1, 2, 1].entries()) {
    const id = `batch-meal-${index + 1}`;
    const { photos } = await f.addMeal(id, { photos: count });
    mealIds.push(id);
    for (const p of photos) photoMap.set(p.id, seq++);
  }
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (!f.readable()) throw new Error('Protected data is unavailable.');
    return ids.map(id => cleanJpeg(photoMap.get(id) ?? 0));
  });
  return { f, mealIds };
}

/** Mocked API-key adapter that replies with a valid menu for all 6 meals in a batch. */
export function sixReplyApiAdapter(
  id: 'anthropic-api' | 'gemini-api',
): MealPhotoAdapter {
  const ok =
    id === 'anthropic-api'
      ? {
          status: 200,
          json: {
            type: 'message',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: '김치찌개' }],
          },
        }
      : {
          status: 200,
          json: {
            candidates: [
              {
                finishReason: 'STOP',
                content: { parts: [{ text: '김치찌개' }] },
              },
            ],
          },
        };
  const { http, selected } = photoSelection(id, ok, true, {
    later: [ok, ok, ok, ok, ok],
  });
  return {
    selected,
    submitted: () =>
      http.requests.map(req => ({
        photos: [...(req.body ?? '').matchAll(/"data":"([^"]+)"/g)].map(
          m => m[1]!,
        ),
        text: '',
      })),
  };
}

/** Renders DietMenuAnalysisRoute inside a real NavigationRouteAdapter stack. */
export function renderAnalysisInNavigationStack(
  f: Awaited<ReturnType<typeof setupSixMealsBatchFixture>>['f'],
  ports: Parameters<typeof DietProviders>[0]['analysis'],
  controller: ReturnType<typeof createNavigationController<AppNavigationRoute>>,
) {
  return render(
    <DietProviders
      repository={f.repository}
      session={f.session}
      analysis={ports}
    >
      <NavigationRouteAdapter controller={controller}>
        {actions =>
          actions.route.name === 'diet-menu-analysis' ? (
            <DietMenuAnalysisRoute actions={actions} />
          ) : (
            <DietRouteStub />
          )
        }
      </NavigationRouteAdapter>
    </DietProviders>,
  );
}
