import '../../../../test-support/mocks/memoryDatabase';
import { providerSuccess } from '@orot/model-runtime';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { publicWebSources } from '../../../externalMedicalEvidence/publicWebSources';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { publicSearchNotice } from '../defaultPublicSearch';
import { possibilityModelLocations as locations } from '../testSupport/possibilityModelLocations';
import { possibilityServiceFixture } from '../testSupport/possibilityServiceFixture';
import { publicResponse } from '../testSupport/publicWebEvidenceTestSupport';

import {
  firstWebPage,
  thirdWebPage,
  publicWebPageCases,
} from '../../../externalMedicalEvidence/testSupport/publicWebPageFixtures';

describe.each(['ChatGPT account', 'Anthropic API'] as const)('%s', model => {
  test.each(publicWebPageCases)(
    'keeps and reopens only usable pages: %s',
    (_name, bad, expected) =>
      withMigratedDatabase(async ({ database }) => {
        const world = await possibilityServiceFixture(database);
        await world.start();
        const app = world.app('fresh', locations[model]);
        app.search.mockResolvedValueOnce(
          providerSuccess({
            ...publicResponse,
            citations: [firstWebPage, bad, thirdWebPage],
          }),
        );
        const outcome = await app.send();
        expect(app.search).toHaveBeenCalledTimes(1);
        expect(outcome.status).toBe('answer');
        if (outcome.status !== 'answer') throw new Error(outcome.status);
        expect(outcome.answer).not.toContain(publicSearchNotice('unavailable'));
        expect(app.saves).toEqual(['saved']);
        const saved =
          await createConversationArtifactStorage(database).read('request');
        expect(saved?.answer).toBe(outcome.answer);
        for (const citations of [outcome.citations, saved?.citations])
          expect(
            citations?.flatMap(item => publicWebSources(item) ?? []),
          ).toEqual(expected);
      }),
  );
  test('all invalid pages end as an unavailable optional search without citations', () =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database);
      await world.start();
      const app = world.app('fresh', locations[model]);
      app.search.mockResolvedValueOnce(
        providerSuccess({
          ...publicResponse,
          citations: [{ title: 'Bad page', url: 'file:///synthetic/unsafe' }],
        }),
      );
      const outcome = await app.send();
      expect(app.search).toHaveBeenCalledTimes(1);
      expect(outcome.status).toBe('answer');
      if (outcome.status !== 'answer') throw new Error(outcome.status);
      expect(outcome.answer).toContain(publicSearchNotice('unavailable'));
      expect(
        outcome.citations.flatMap(item => publicWebSources(item) ?? []),
      ).toEqual([]);
    }));
  test('an explicit query with no usable public page never substitutes personal evidence', () =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database, {
        question: '인터넷에서 검색해서 가능한 질환을 알려 주세요.',
      });
      await world.start();
      const app = world.app('fresh', locations[model]);
      app.search.mockResolvedValueOnce(
        providerSuccess({
          ...publicResponse,
          citations: [{ title: 'Bad page', url: 'file:///synthetic/unsafe' }],
        }),
      );
      expect((await app.send()).status).not.toBe('answer');
      expect(app.search).toHaveBeenCalledTimes(1);
      expect(app.saves).toEqual([]);
      expect(await world.reopened()).toBeFalsy();
    }));
});
