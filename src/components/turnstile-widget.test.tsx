// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Props = {
  onSuccess: (token: string) => void;
  scriptOptions: { onError: () => void };
};
const widget = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: (props: unknown) => {
    widget.props = props;
    return null;
  },
}));

const load = async () => {
  vi.stubEnv('NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY', 'site-key');
  vi.resetModules();
  return import('./turnstile-widget');
};
const props = () => widget.props as Props;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('says why sign-up cannot go on when the check is blocked', async () => {
  const { TurnstileWidget } = await load();
  render(<TurnstileWidget onVerify={vi.fn()} resetSignal={0} />);
  expect(screen.queryByRole('alert')).toBeNull();
  act(() => props().scriptOptions.onError());
  expect(screen.getByRole('alert').textContent).toMatch(/ad blocker/);
});

it('shows it is waiting, then gives up on a check that never answers', async () => {
  const { TurnstileWidget } = await load();
  const onVerify = vi.fn();
  render(<TurnstileWidget onVerify={onVerify} resetSignal={0} />);
  act(() => vi.advanceTimersByTime(4_000));
  expect(screen.getByRole('status').textContent).toMatch(/Checking/);
  act(() => vi.advanceTimersByTime(16_000));
  expect(screen.getByRole('alert')).toBeTruthy();
  // It can still arrive on a very slow connection.
  act(() => props().onSuccess('token'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(onVerify).toHaveBeenCalledWith('token');
});

it('frees the pack stage when the check cannot load', async () => {
  const { TurnstileChallengeProvider, useTurnstileChallenge } = await load();
  let request: () => Promise<string> = async () => '';
  const Ask = () => {
    request = useTurnstileChallenge().requestTurnstileToken;
    return null;
  };
  render(
    <TurnstileChallengeProvider>
      <Ask />
    </TurnstileChallengeProvider>,
  );
  let answer = Promise.resolve('');
  act(() => {
    answer = request();
  });
  const refused = expect(answer).rejects.toThrow(/did not load/);
  expect(screen.getByLabelText('Pack opening security check')).toBeTruthy();
  act(() => vi.advanceTimersByTime(20_000));
  await refused;
  expect(screen.queryByLabelText('Pack opening security check')).toBeNull();
});
