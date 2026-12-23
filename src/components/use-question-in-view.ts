import { useEffect, type RefObject } from 'react';

/** Below the desktop layout, a top bar and a tab bar cover the page's edges. */
const DESKTOP_WIDTH = 1280;
const BARS = { top: 76, bottom: 72 };
const NO_BARS = { top: 16, bottom: 16 };
/** The clock floats over the right edge, so a narrow screen needs its row free. */
const NARROW_WIDTH = 640;
const CLOCK_ROW = 56;

/** How far to scroll so an open question can be read whole; 0 when it already can. */
export function questionScroll(
  panel: { top: number; bottom: number },
  questionTop: number,
  screen: { width: number; height: number },
): number {
  const bars = screen.width >= DESKTOP_WIDTH ? NO_BARS : BARS;
  if (panel.top >= bars.top && panel.bottom <= screen.height - bars.bottom) return 0;
  if (panel.bottom - panel.top <= screen.height - bars.top - bars.bottom) {
    return panel.top - bars.top;
  }
  return questionTop - bars.top - (screen.width < NARROW_WIDTH ? CLOCK_ROW : 0);
}

/**
 * Brings a question into view the moment its clock starts. The button that
 * opens it sits lower than the question itself, so on a phone the text could
 * land under the top bar while the seconds ran.
 */
export function useQuestionInView(
  panel: RefObject<HTMLElement | null>,
  question: RefObject<HTMLElement | null>,
  openId: string | null,
) {
  useEffect(() => {
    if (!openId || !panel.current || !question.current) return;
    const by = questionScroll(
      panel.current.getBoundingClientRect(),
      question.current.getBoundingClientRect().top,
      { width: window.innerWidth, height: window.innerHeight },
    );
    if (by) window.scrollBy(0, by);
    // The button that opened it is gone: a screen reader reads the question
    // out, and the next Tab reaches the first answer.
    question.current.focus({ preventScroll: true });
  }, [panel, question, openId]);
}
