// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBackToClose } from './use-back-to-close';

function Window({ open, onClose }: { open: boolean; onClose: () => void }) {
  useBackToClose(open, onClose);
  return null;
}

/** jsdom goes back asynchronously, like a browser. */
async function goBack() {
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}

afterEach(cleanup);

describe('useBackToClose', () => {
  it('closes the open window on Back and stays on the page', async () => {
    window.history.pushState({ page: 'list' }, '', '/list');
    const onClose = vi.fn();
    const view = render(<Window open onClose={onClose} />);
    expect(window.location.pathname).toBe('/list');
    await goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/list');
    view.rerender(<Window open={false} onClose={onClose} />);
  });

  it('closes only the top window when two are open', async () => {
    window.history.pushState({}, '', '/two');
    const lower = vi.fn();
    const upper = vi.fn();
    render(<Window open onClose={lower} />);
    const top = render(<Window open onClose={upper} />);
    await goBack();
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
    top.unmount();
    await goBack();
    expect(lower).toHaveBeenCalledTimes(1);
  });

  it('stays on the page when the page closes its own window on Back', async () => {
    window.history.pushState({ page: 'sets' }, '', '/sets');
    const onClose = vi.fn();
    const view = render(<Window open={false} onClose={onClose} />);
    const pageListener = () => view.rerender(<Window open={false} onClose={onClose} />);
    window.addEventListener('popstate', pageListener);
    view.rerender(<Window open onClose={onClose} />);
    await goBack();
    window.removeEventListener('popstate', pageListener);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/sets');
  });

  it('never loses a Back press after a window was closed with its button', async () => {
    window.history.pushState({}, '', '/before');
    window.history.pushState({}, '', '/after');
    const onClose = vi.fn();
    const view = render(<Window open onClose={onClose} />);
    view.rerender(<Window open={false} onClose={onClose} />);
    // Opening again reuses the entry the first window left.
    const length = window.history.length;
    view.rerender(<Window open onClose={onClose} />);
    expect(window.history.length).toBe(length);
    view.rerender(<Window open={false} onClose={onClose} />);
    await goBack();
    expect(onClose).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/before');
  });
});
