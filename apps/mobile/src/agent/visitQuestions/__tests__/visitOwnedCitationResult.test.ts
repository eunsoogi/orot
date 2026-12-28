import { onDeviceReport } from '../testSupport/onDeviceReport';
import {
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

const configurations = [
  ['complete mirror', ['evidence-1', 'evidence-2'], true],
  ['native absent mirror', undefined, true],
  ['native empty mirror', [], true],
  ['remote explicit empty mirror', [], true],
  ['partial mirror', ['evidence-1'], true],
  ['verified unused extra', ['evidence-1', 'evidence-2'], true],
  ['remote verified unused extra', ['evidence-1', 'evidence-2'], true],
  ['foreign extra', ['evidence-1', 'foreign-reference'], false],
  ['explicit null', null, false],
  ['duplicate mirror', ['evidence-1', 'evidence-1'], false],
  ['foreign nested reference', ['evidence-1'], false],
  ['foreign nested with empty native mirror', [], false],
  ['unsafe nested question', ['evidence-1'], false],
  ['stale before display', ['evidence-1'], false],
] as const;

test.each(configurations)(
  'the actual Visit workflow exposes only validated question references: %s',
  async (mode, mirror, ready) => {
    const prepared = preparedContext();
    const [read, script] = successfulOutputs(
      prepared.initialEvidence,
      prepared.supplementalEvidence,
      prepared.evidence.batch,
    );
    const response = JSON.parse(script!);
    const questions = response.value.questions;
    const remote = mode.startsWith('remote');
    const unusedExtra = mode.endsWith('verified unused extra');
    if (mode.startsWith('foreign nested'))
      questions[0].evidenceIds = ['foreign-reference'];
    else if (!unusedExtra) questions[0].evidenceIds = ['evidence-1'];
    if (mode === 'unsafe nested question')
      questions[0].rationale = '지금 약을 중단하세요.';
    if (mirror === undefined) delete response.citations;
    else response.citations = mirror;

    const revalidate = jest.mocked(prepared.revalidateEvidence);
    const acquired = [
      read!,
      JSON.stringify(response),
      JSON.stringify(response),
    ];
    const { provider: transport, requests } = makeProvider(acquired);
    const provider: LanguageModelProvider = {
      ...transport,
      capabilities: { ...transport.capabilities, structuredOutput: true },
      async generate(request) {
        const outcome = await transport.generate(request);
        if (!outcome.ok || outcome.value.finishReason !== 'complete')
          return outcome;
        return providerSuccess({
          ...outcome.value,
          structuredOutput: JSON.parse(outcome.value.text),
        });
      },
    };
    const { selection, option } = selectedOption(provider);
    let terminalProved = false;
    revalidate.mockImplementation(async references => {
      if (
        mode === 'stale before display' &&
        requests.length >= 2 &&
        references.includes(prepared.initialEvidence) &&
        references.includes(prepared.supplementalEvidence)
      ) {
        // A late report owner can disappear after the model has completed.
        terminalProved = true;
        return false;
      }
      return true;
    });
    const confirmConsent = jest.fn(async () => true);
    const result = await runVisitQuestionWorkflow({
      prepared,
      ...(remote
        ? { selection, providerOptions: [option] }
        : onDeviceReport(provider)),
      recipient: 'synthetic-selected-account',
      confirmConsent,
    });
    expect(confirmConsent).toHaveBeenCalledTimes(remote ? 2 : 0);
    expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
    if (!ready) {
      expect(result.status).toBe(
        mode === 'stale before display'
          ? 'refresh_required'
          : 'rejected_output',
      );
      expect(result).not.toHaveProperty('questions');
      if (mode === 'stale before display') expect(terminalProved).toBe(true);
      expect(requests.length).toBeLessThanOrEqual(3);
      return;
    }
    if (result.status !== 'ready') throw new Error(mode + ': ' + result.status);
    expect(requests).toHaveLength(2);
    expect(result.questions.map(question => question.citations)).toEqual([
      [unusedExtra ? prepared.supplementalEvidence : prepared.initialEvidence],
      [prepared.supplementalEvidence],
      [prepared.supplementalEvidence],
    ]);
    expect(revalidate.mock.lastCall?.[0]).toEqual(
      unusedExtra
        ? [prepared.supplementalEvidence]
        : [prepared.initialEvidence, prepared.supplementalEvidence],
    );
  },
);
