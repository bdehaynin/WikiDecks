import { describe, expect, it } from 'vitest';

import { questionScroll } from './use-question-in-view';

const phone = { width: 390, height: 664 };

describe('questionScroll', () => {
  it('leaves a question that can be read whole where it is', () => {
    expect(questionScroll({ top: 90, bottom: 560 }, 200, phone)).toBe(0);
  });

  it('brings the panel under the top bar when it fits', () => {
    expect(questionScroll({ top: -60, bottom: 420 }, 66, phone)).toBe(-136);
    expect(questionScroll({ top: 300, bottom: 780 }, 420, phone)).toBe(224);
  });

  it('starts at the question, below the clock, when the panel is too tall', () => {
    expect(questionScroll({ top: 200, bottom: 900 }, 400, phone)).toBe(268);
  });

  it('needs no clock row on a phone held sideways', () => {
    expect(questionScroll({ top: 100, bottom: 500 }, 230, { width: 740, height: 340 })).toBe(154);
  });

  it('only counts the bars where they exist', () => {
    expect(questionScroll({ top: 20, bottom: 750 }, 120, { width: 1366, height: 768 })).toBe(0);
  });
});
