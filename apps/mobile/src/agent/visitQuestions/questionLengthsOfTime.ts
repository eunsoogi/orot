const hoursAndMinutes =
  /(?<![\d.,])([+\-−]?)(\d[\d,]*)\s*시간\s*(\d{1,2})\s*분(?!\d)/gu;

/** `7시간 12분` is one amount. Its parts alone prove nothing: neither 7 hours
 * nor 12 minutes was measured. Only `7시간 0분` also says 7 hours. */
export function lengthsOfTime(text: string) {
  const facts: string[] = [];
  const rest = text.replace(
    hoursAndMinutes,
    (_, sign: string, hours: string, minutes: string) => {
      const amount =
        (sign && sign !== '+' ? '-' : '') +
        Number(hours.replaceAll(',', '')).toString();
      facts.push(`${amount}:${minutes.padStart(2, '0')}\u0000시간분`);
      if (Number(minutes) === 0) facts.push(`${amount}\u0000시간`);
      return ' ';
    },
  );
  return { facts, rest };
}
