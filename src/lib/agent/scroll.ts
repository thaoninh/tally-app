/**
 * Bug #36: where the chat scrolls while an answer is written. It follows the answer only until the
 * question reaches the top (less `gap`), then holds there so the reader starts at what they asked.
 */
export function followQuestion(questionTop: number, scrollHeight: number, clientHeight: number, gap = 12) {
  const want = Math.max(0, questionTop - gap);
  const bottom = Math.max(0, scrollHeight - clientHeight);
  return { top: Math.min(want, bottom), reached: bottom >= want };
}
