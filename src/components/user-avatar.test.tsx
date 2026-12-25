// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { UserAvatar } from './user-avatar';

it('shows the initial when the photo no longer exists, and tries a new photo again', () => {
  const { container, rerender } = render(
    <UserAvatar username="Ada" src="https://x.test/old.jpg" />,
  );
  fireEvent.error(container.querySelector('img')!);
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toBe('A');
  rerender(<UserAvatar username="Ada" src="https://x.test/new.jpg" />);
  expect(container.querySelector('img')?.getAttribute('src')).toBe('https://x.test/new.jpg');
});
