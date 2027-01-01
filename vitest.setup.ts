import { beforeEach } from 'vitest';

import { keepAnswer } from './src/lib/last-answer';

// Component tests share one browser history per file. A new entry per test keeps
// `useKeptPlace` from bringing back the list the previous test left.
beforeEach(() => {
  if (typeof window !== 'undefined') window.history.pushState(null, '', window.location.href);
});

// Nor does a page start with what the previous test's server said.
let test = 0;
beforeEach(() => keepAnswer('test', `test-${(test += 1)}`, test));

// The default second is too short when every core is busy with other test files.
if (typeof window !== 'undefined') {
  const { configure } = await import('@testing-library/react');
  configure({ asyncUtilTimeout: 3_000 });
}
