import {
  ANALYSIS_RESPONSE_RESERVE,
  fitsAnalysisContext,
} from '@orot/agent-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { withDailyReadGuidance } from '../dailyReportModelPrompt';
import { offerDailyReportTools } from '../dailyReportToolOffer';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { parseReportModelResponse } from '../dailyReportModelAnalysis';

test('the smallest Daily wire names index zero and cannot guess a shifted source', () => {
  const facts = [{ text: 'synthetic observation', role: 'evidence' as const }];
  const request = buildDailyReportModelRequest({
    facts,
    selected: { provider: { capabilities: { structuredOutput: true } } },
  });
  const [system, user] = request.messages;
  if (
    system?.role !== 'system' ||
    user?.role !== 'user' ||
    typeof user.content !== 'string'
  )
    throw Error('Expected the normal system and fact payload messages.');
  expect(system.content).toEqual(expect.stringMatching(/one takeaway/i));
  expect(system.content).toEqual(
    expect.stringContaining('supplied fact.index values'),
  );
  expect(system.content).toEqual(expect.stringContaining('including 0'));
  expect(system.content).not.toEqual(expect.stringContaining('indexes=1'));
  expect(JSON.stringify(request)).not.toContain('analysis');
  expect(JSON.parse(user.content)).toEqual({
    facts: [{ ...facts[0], index: 0 }],
  });
  expect(parseReportModelResponse({ indexes: [1] }, facts)).toBeNull();
  expect(parseReportModelResponse({ indexes: [0] }, facts)).toEqual({
    indexes: [0],
  });
});

test('Daily can dispatch a boundary offer with the shared health tool without relaxing the cap', () => {
  const [healthTool] = offerDailyReportTools({
    toolCalling: true,
    extendedReadConsent: true,
  }).definitions.filter(tool => tool.name === appDataReads.health);
  if (!healthTool) throw new Error('Expected shared health tool.');
  const offer = (length: number) => {
    const request = buildDailyReportModelRequest({
      facts: [
        {
          text: 'synthetic observation ' + 'A'.repeat(length),
          role: 'evidence',
        },
      ],
      selected: { provider: { capabilities: { structuredOutput: true } } },
    });
    return {
      ...request,
      messages: withDailyReadGuidance(request.messages, 1),
      tools: [healthTool],
      maxOutputTokens: ANALYSIS_RESPONSE_RESERVE,
    };
  };
  expect(fitsAnalysisContext(offer(1000), 8192, 8192)).toBe(true);
  expect(fitsAnalysisContext(offer(20000), 8192, 8192)).toBe(false);
});
