import { describe, expect, it } from 'vitest';

import { registerErrors, validatePasswordStrength } from './register-input';

const good = { email: 'ada@example.com', username: 'Ada_1815', password: 'long enough' };

describe('registerErrors', () => {
  it('lets a correct sign-up through, spaces around it included', () => {
    expect(registerErrors(good)).toEqual({});
    expect(registerErrors({ ...good, email: ' ada@example.com ', username: ' Ada_1815 ' })).toEqual(
      {},
    );
  });

  it('names every field that is wrong at once', () => {
    expect(
      Object.keys(registerErrors({ email: 'ada@', username: 'a b', password: 'short' })),
    ).toEqual(['email', 'username', 'password']);
    expect(registerErrors({ ...good, password: 'x'.repeat(201) }).password).toMatch(/at most 200/);
  });

  it('refuses blocked usernames, the server\u2019s own words included', () => {
    expect(registerErrors({ ...good, username: 'Bad_Word' }, 'badword').username).toMatch(
      /not allowed/,
    );
  });

  it('does not count the spaces around a password, which are not saved', () => {
    expect(validatePasswordStrength('         ')).not.toBeNull();
    expect(validatePasswordStrength('ab      ')).not.toBeNull();
    expect(validatePasswordStrength(' longenough ')).toBeNull();
  });
});
