// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { OfflineGuard } from './offline-guard';
import { ToastProvider } from './toast-provider';

const onLine = vi.spyOn(navigator, 'onLine', 'get');

afterEach(cleanup);

function page() {
  const follow = vi.fn((event: React.MouseEvent) => event.preventDefault());
  render(
    <ToastProvider>
      <OfflineGuard />
      <a href="/collection" onClick={follow}>
        Collection
      </a>
      <a href="#top" onClick={follow}>
        Top
      </a>
    </ToastProvider>,
  );
  return follow;
}

it('holds a link back while offline and says why', () => {
  onLine.mockReturnValue(false);
  const follow = page();
  expect(fireEvent.click(screen.getByText('Collection'))).toBe(false);
  expect(follow).not.toHaveBeenCalled();
  expect(screen.getByText(/You are offline/)).toBeTruthy();
  fireEvent.click(screen.getByText('Top'));
  expect(follow).toHaveBeenCalledTimes(1);
});

it('leaves links alone while online', () => {
  onLine.mockReturnValue(true);
  const follow = page();
  fireEvent.click(screen.getByText('Collection'));
  expect(follow).toHaveBeenCalledTimes(1);
});
