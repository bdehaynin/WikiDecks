import { beforeEach } from 'vitest';

// Component tests share one browser history per file. A new entry per test keeps
// `useKeptPlace` from bringing back the list the previous test left.
beforeEach(() => {
  if (typeof window !== 'undefined') window.history.pushState(null, '', window.location.href);
});
