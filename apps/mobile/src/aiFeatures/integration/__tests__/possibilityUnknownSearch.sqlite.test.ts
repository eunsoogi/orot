// The real report service, protected journal and archive with synthetic provider outcomes.
import '../../../../test-support/mocks/memoryDatabase';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { publicWebSources } from '../../../externalMedicalEvidence/publicWebSources';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { t } from '../../../i18n';
import { publicSearchNotice } from '../defaultPublicSearch';
import { possibilityModelLocations as locations } from '../testSupport/possibilityModelLocations';
import {
  citedWebSearch,
  failLaterWebSearch,
  failedWebSearch,
} from '../testSupport/laterWebSearch';
import {
  isWebConsent,
  pauseWhen,
  possibilityServiceFixture,
  typedPossibilityEntry,
} from '../testSupport/possibilityServiceFixture';

const unknown = () => new Error('synthetic unknown dispatch');
const literature = t('ragConversation.unreadSource.externalMedical');

test.each(['ChatGPT account', 'Anthropic API'] as const)(
  '%s first unknown web search closes the actual claim without citing it',
  name =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database);
      await world.start();
      const app = world.app('fresh', locations[name]);
      const onToolEvent = jest.fn();
      let closed: Awaited<ReturnType<typeof database.execute>>['rows'] = [];
      const generate = app.generate.getMockImplementation()!;
      app.generate.mockImplementation(async request => {
        const state = await database.execute(
          "SELECT status, result FROM conversation_operation_journal WHERE operation_id LIKE '%:search'",
        );
        if (state.rows.length) closed = state.rows;
        return generate(request);
      });
      app.search.mockRejectedValue(unknown());
      const result = await app.send({ onToolEvent });
      if (result.status !== 'answer') throw new Error(result.status);
      expect(app.search).toHaveBeenCalledTimes(1);
      expect(app.saves).toEqual(['saved']);
      expect(await world.reopened()).toBe(result.answer);
      expect(
        result.answer.split(publicSearchNotice('unavailable')),
      ).toHaveLength(2);
      expect(result.answer).not.toContain(literature);
      expect(
        result.citations.flatMap(item => publicWebSources(item) ?? []),
      ).toEqual([]);
      expect(closed).toContainEqual({ status: 'closed_unknown', result: null });
      expect(
        onToolEvent.mock.calls
          .flat()
          .filter(event => event.toolName === conversationToolIds.web)
          .map(event => event.status),
      ).toEqual(['started', 'failed']);
    }),
);

test.each(['ChatGPT account', 'Anthropic API'] as const)(
  '%s unknown search after a cold pause dispatches only once',
  name =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database);
      await world.start();
      const first = world.app('fresh', locations[name]);
      await pauseWhen(first, isWebConsent);
      const last = world.app('restarted', locations[name]);
      last.search.mockRejectedValue(unknown());
      expect(await last.resume()).toMatchObject({
        outcome: { status: 'answer' },
      });
      expect(first.search).not.toHaveBeenCalled();
      expect(last.search).toHaveBeenCalledTimes(1);
      expect(
        (await world.reopened())?.split(publicSearchNotice('unavailable')),
      ).toHaveLength(2);
    }),
);

test.each(['ChatGPT account', 'Anthropic API'] as const)(
  '%s unknown outcome closed before a cold pause keeps the gap without re-dispatch',
  name =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database);
      await world.start();
      const first = world.app('fresh', locations[name]);
      first.search.mockRejectedValue(unknown());
      await pauseWhen(first, () => first.search.mock.calls.length > 0);
      const last = world.app('restarted', locations[name]);
      expect(await last.resume()).toMatchObject({
        outcome: { status: 'answer' },
      });
      expect(first.search).toHaveBeenCalledTimes(1);
      expect(last.search).not.toHaveBeenCalled();
      expect(
        (await world.reopened())?.split(publicSearchNotice('unavailable')),
      ).toHaveLength(2);
    }),
);

test.each([
  '인터넷에서 검색해서 가능한 질환을 알려 주세요.',
  '관련 논문을 찾아서 가능한 질환을 설명해 주세요.',
])('explicit source stays mandatory: %s', question =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database, {
      question,
      entry: typedPossibilityEntry,
    });
    await world.start();
    const app = world.app();
    app.search.mockRejectedValue(unknown());
    const result = await app.send();
    expect(result.status).not.toBe('answer');
    expect(app.search).toHaveBeenCalledTimes(1);
    expect(app.saves).toEqual([]);
    expect(await world.reopened()).toBeFalsy();
  }),
);

test.each(['safety_refusal', 'context_limit', 'output_length_limit'] as const)(
  'plain reported %s is not an unknown dispatch',
  code =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database);
      await world.start();
      const app = world.app();
      app.search.mockResolvedValue(failedWebSearch(code));
      expect((await app.send()).status).not.toBe('answer');
      expect(app.saves).toEqual([]);
      expect(await world.reopened()).toBeFalsy();
    }),
);

test('later unknown search keeps successful first source after a cold pause', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const first = world.app();
    failLaterWebSearch(first);
    first.search
      .mockResolvedValueOnce(citedWebSearch())
      .mockRejectedValue(unknown());
    await pauseWhen(first, () => first.search.mock.calls.length > 1);
    const last = world.app('restarted');
    expect(await last.resume()).toMatchObject({
      outcome: { status: 'answer' },
    });
    expect(first.search).toHaveBeenCalledTimes(2);
    expect(last.search).not.toHaveBeenCalled();
    expect(
      (await world.reopened())?.split(publicSearchNotice('later_unavailable')),
    ).toHaveLength(2);
  }));

test.each([false, true])(
  'unknown and reported failure spend the same model/search calls, later=%s',
  async later => {
    const measured: { generate: number; search: number; answer: string }[] = [];
    for (const isUnknown of [false, true]) {
      await withMigratedDatabase(async ({ database }) => {
        const world = await possibilityServiceFixture(database);
        await world.start();
        const app = world.app();
        if (later) failLaterWebSearch(app);
        if (later) app.search.mockResolvedValueOnce(citedWebSearch());
        if (isUnknown) app.search.mockRejectedValue(unknown());
        else app.search.mockResolvedValue(failedWebSearch());
        const result = await app.send();
        if (result.status !== 'answer') throw new Error(result.status);
        measured.push({
          generate: app.generate.mock.calls.length,
          search: app.search.mock.calls.length,
          answer: result.answer,
        });
      });
    }
    expect(measured[1]).toEqual(measured[0]);
  },
);
