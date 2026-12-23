import { declaredResultTurn } from '@orot/agent-runtime';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { appendDailyReadResult } from './dailyReportReadContinuation';
import type { DailyDeclaredResults } from './dailyReportToolOffer';

/** The calls of one report that ran nothing. The first answer also names the
 * reads among `tools` that this report can run. */
export function dailyDeclaredAnswers(declared: DailyDeclaredResults) {
  const turn = declaredResultTurn();
  return {
    settled: turn.settled,
    append(
      messages: LanguageModelRequest['messages'],
      sent: LanguageModelResponse['toolCalls'][number],
      tools: readonly { readonly name: string }[],
    ) {
      const usable = tools
        .map(({ name }) => name)
        .filter(name => !declared.has(name));
      const result = turn.answer(sent, declared.get(sent.name)!, usable);
      // No parser checked these arguments, so they are not sent back.
      return appendDailyReadResult(
        messages,
        { ...sent, arguments: {} },
        result,
      );
    },
  };
}
