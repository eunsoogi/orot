// Plain explicit requests can remember any admissible topic. A reference to an
// AI artifact is not a user-authored statement (that requires its own typed action).
const commandPrefix =
  /^(?:(?:과거 건강 기록으로 저장|기억|기록|저장)해(?:\s*(?:줘|주세요))?|(?:please\s+)?(?:remember|save)(?:\s+(?:this|as (?:past health history|a memory)|this as (?:past health history|a memory)))?)\s*[:：]\s*([\s\S]+)$/iu;
const englishStatement = /^(?:please\s+)?remember that\s+([\s\S]+)$/iu;
const commandSuffix =
  /^([\s\S]+?)\s+(?:(?:과거 )?건강 기록(?:으로|에) |병력으로 )?(?:저장|기록|기억)해(?:\s*(?:줘|주세요))?[.!。]?$/u;
const payload = (question: string) => {
  const text = question.trim();
  return (
    commandPrefix.exec(text)?.[1] ??
    englishStatement.exec(text)?.[1] ??
    commandSuffix.exec(text)?.[1]
  )?.trim();
};

// "비밀인데 …" tells something private, and "비번이라 쉬어요" is a day off.
const secretName =
  /비밀\s*(?:번호|키|코드|문구|구문|질문|단어)|비번(?!\s*(?:인|날|때|이라(?!고)|이에요|이야|입니다))|비번[^.!?\n]*\d{3}|패스\s*워드|패스\s*코드|핀\s*(?:번호|코드)|암호(?!화)|복구\s*(?:코드|구문)|인증\s*(?:코드|번호)|토큰\s*값/u;
/** A password, a credential or a code. It is neither kept nor sent for keeping. */
export const holdsSecret = (text: string): boolean =>
  secretName.test(text) ||
  /\b(?:password|passphrase|api[ _-]*key|secret|credential|access[ _-]*token|refresh[ _-]*token|recovery[ _-]*(?:code|phrase)|otp|pin|sk-(?:proj-)?[\w-]{10,}|gh[pousr]_[\w]{10,})\b/iu.test(
    text,
  );

/** Do not turn raw secrets, opt-outs, hypothetical or quoted content into durable memory.
 * This is a conservative text classifier, not proof that general prose contains no sensitive values. */
export function isEligibleConversationMemorySource(text: string): boolean {
  return (
    Boolean(text.trim()) &&
    !holdsSecret(text) &&
    !/[?？`<>「」“”"]|https?:\/\/|예를\s*들|만약|가정(?:하|이|이라)|인용|기억하지|저장하지|기록하지/iu.test(
      text,
    ) &&
    !/\b(?:(?:never|not|don't)\s+(?:retain|preserve|memorize|archive|log|record|store|remember|save)|hypothetical|suppose|imagine|if|for example)\b/iu.test(
      text,
    )
  );
}

/** A trailing reminder can bind only the exact complete current first-person
 * statement, never the reminder itself or a prior/AI-produced report. Keep the
 * local transport fence even when its payload cannot safely be selected. */
export function currentStatementReminder(
  question: string,
): { statement?: string } | undefined {
  const source = question.trim();
  const veto =
    /\s+(?:(?:please\s+)?(?:do\s+not|don't|don’t|never)\s+(?:save|remember|retain|store)(?:\s+(?:this|that|it))?|(?:저장|기억|보관|기록|남기)(?:하지|지)\s*마(?:세요|요|달라고|라)?)[.!。]?$/iu.exec(
      source,
    );
  const match =
    /^([\s\S]+?[.!。?？])\s+(?:이\s*내용(?:을)?\s*기억해(?:\s*(?:줘|주세요))?|(?:please\s+)?remember\s+this)[.!。]?$/iu.exec(
      veto ? source.slice(0, veto.index) : source,
    );
  if (!match) return;
  const statement = match[1].trim();
  // Separate legacy requests about a report or non-first-person content retain their routing.
  if (!/^(?:저는|제가|나는|내가|I)\s/iu.test(statement)) return;
  const withdrawsRetention =
    /\b(?:do\s+not|never|no\s+consent|no\s+authorization|withdraw|revoke)\b[^.!。]{0,55}\b(?:retention|memorization|storing|saving|consent|authorization)\b|\b(?:delet(?:e|ion)|remov(?:e|ed|al)|eras(?:e|ure))\b[^.!。]{0,55}\b(?:this|that|it|note|memory|record)\b|(?:이\s*(?:내용|메모|기록)|기억에서)[^.!。]{0,40}(?:삭제|지우|동의하지|동의를\s*철회)/iu.test(
      statement,
    );
  if (
    veto ||
    withdrawsRetention ||
    statement.length < 8 ||
    statement.length > 900 ||
    !/^[^\r\n.!。]+[.!。]$/u.test(statement) ||
    /['‘’«‹]|\b(?:said|wrote|quoted|told|heard)\b|(?:라고|라며)\s*(?:말|했|써)|(?:기억|저장|기록|보관|보존|수집)\s*(?:하지|하고\s*싶지|할\s*필요(?:가)?\s*없)|남기(?:지|고\s*싶지)|\b(?:do\s+not|am\s+not|never)\b[^.!。]{0,48}\b(?:sav(?:e|ed|ing)|remember|retain|store)\b|\bforget\s+(?:this|that|it|anything)\b/iu.test(
      statement,
    ) ||
    !isEligibleConversationMemorySource(source)
  )
    return {};
  return { statement };
}

/** Recognize intent independently so a denied local payload cannot fall through to a provider. */
export function hasConversationMemoryCommand(question: string): boolean {
  return (
    Boolean(currentStatementReminder(question)) ||
    payload(question) !== undefined
  );
}

/** Only a complete current-message command authorizes a local write without a fresh review. */
export function conversationHistoryIntent(
  question: string,
): string | undefined {
  const reminder = currentStatementReminder(question);
  if (reminder) return reminder.statement;
  const text = payload(question);
  return text &&
    text.length <= 900 &&
    !isHistoryPointer(text) &&
    isEligibleConversationMemorySource(text)
    ? text
    : undefined;
}

// A sentence with a verb, so that "내 병을 기억해" alone states nothing.
const statementEnd =
  /(?:[다요죠네음함임지야어아해])\s*[.!。]?$|^(?:i|my|i['’]m)\b.+\s/iu;

export const isStatement = (text: string) => statementEnd.test(text);

/** What a request to remember states itself, when it states something. */
export function statementToRemember(question: string): string | undefined {
  const own = conversationHistoryIntent(question);
  return own && isStatement(own) ? own : undefined;
}

/** A referential save command is not itself a user fact or report-save authority. */
export function isHistoryPointer(text: string): boolean {
  return /^(?:(?:이|그|저)(?:거|것| 내용| 보고서| 답변| 요약)|(?:방금|아까|위에서) 말한 (?:것|내용)|(?:위|방금|아까) (?:내용|답변|보고서|요약)|(?:this|that|the last|the previous) (?:answer|response|report|summary)|this|that)(?:을|를|은|는|도)?$/iu.test(
    text.trim(),
  );
}

export function isReferentialHistoryCommand(question: string): boolean {
  const text = payload(question);
  return Boolean(text && isHistoryPointer(text));
}
