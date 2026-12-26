import { describe, expect, it } from 'vitest';
import { cn } from './cn';

describe('cn', () => {
  it('keeps the background colour under a gradient', () => {
    expect(cn('bg-zinc-950 bg-gradient-to-br p-4')).toBe('bg-zinc-950 bg-gradient-to-br p-4');
  });

  it('lets the last of two colours or two gradients win', () => {
    expect(cn('bg-red-500', 'bg-blue-500')).toBe('bg-blue-500');
    expect(cn('bg-gradient-to-r', 'bg-gradient-to-br')).toBe('bg-gradient-to-br');
  });
});
