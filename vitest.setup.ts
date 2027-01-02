import { afterEach, beforeEach } from 'vitest';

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

// React only warns about two neighbours with one key, then leaves the old one on the page: the last
// question's answers stayed above the next one's. Such a warning fails the test.
const repeatedKeys: string[] = [];
const printError = console.error;
console.error = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].includes('two children with the same key')) {
    repeatedKeys.push(String(args[1]));
  }
  printError(...args);
};
afterEach(() => {
  const keys = repeatedKeys.splice(0);
  if (keys.length > 0) throw new Error(`Two neighbours share a React key: ${keys.join(', ')}`);
});
