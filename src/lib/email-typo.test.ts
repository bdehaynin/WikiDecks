import { describe, expect, it } from 'vitest';

import { likelyEmail } from './email-typo';

describe('likelyEmail', () => {
  it.each([
    ['ada@gmial.com', 'ada@gmail.com'],
    ['ada@gmai.com', 'ada@gmail.com'],
    ['ada@gmaill.com', 'ada@gmail.com'],
    ['ada@gnail.com', 'ada@gmail.com'],
    ['Ada.L@Gmail.Con ', 'ada.l@gmail.com'],
    ['ada@gmail.co', 'ada@gmail.com'],
    ['ada@gmail.fr', 'ada@gmail.com'],
    ['ada@hotmial.fr', 'ada@hotmail.fr'],
    ['ada@outlok.com', 'ada@outlook.com'],
    ['ada@yahoo.cm', 'ada@yahoo.com'],
    ['ada@school.con', 'ada@school.com'],
  ])('%s is probably %s', (typed, meant) => {
    expect(likelyEmail(typed)).toBe(meant);
  });

  it.each([
    'ada@gmail.com',
    'ada@mail.com',
    'ada@ymail.com',
    'ada@email.cz',
    'ada@yahoo.co.uk',
    'ada@hotmail.ca',
    'ada@startup.co',
    'ada@sub.school.edu',
    'ada@gmail',
    'ada',
    '',
  ])('%s is left alone', (typed) => {
    expect(likelyEmail(typed)).toBeNull();
  });
});
