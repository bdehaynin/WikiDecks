// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { QuizOptions } from './wiki-battle-shared';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/battle',
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'loading' }) }));

afterEach(cleanup);

describe('answering from the keyboard', () => {
  const show = (disabled: boolean, extra?: React.ReactNode) => {
    const onAnswer = vi.fn();
    render(
      <>
        <QuizOptions
          options={['w', 'x', 'y', 'z']}
          chosen={null}
          disabled={disabled}
          onAnswer={onAnswer}
        />
        {extra}
      </>,
    );
    return onAnswer;
  };

  it('takes the letter or the number of an answer, and nothing else', () => {
    const onAnswer = show(false);
    fireEvent.keyDown(window, { key: 'c' });
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: 'e' });
    fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
    expect(onAnswer.mock.calls).toEqual([[2], [0]]);
  });

  it('stays quiet once answered, and behind an open window', () => {
    const answered = show(true);
    fireEvent.keyDown(window, { key: 'a' });
    expect(answered).not.toHaveBeenCalled();
    cleanup();
    const covered = show(false, <div role="dialog">Forfeit?</div>);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'a' });
    expect(covered).not.toHaveBeenCalled();
  });
});
