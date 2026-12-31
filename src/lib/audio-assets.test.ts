import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AUDIO_PATHS } from './audio';

/**
 * MP3 plays in every browser and is 9 times smaller than the recordings in
 * `design/audio`. The Packs page loads three of these before the player asks for one.
 */
it('ships a small MP3 file for every configured sound', () => {
  for (const path of Object.values(AUDIO_PATHS)) {
    expect(path).toMatch(/\.mp3$/);
    const file = readFileSync(join(process.cwd(), 'public', path));
    expect(file.length).toBeGreaterThan(1000);
    expect(file.length).toBeLessThan(30_000);
  }
});
