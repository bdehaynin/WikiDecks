import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AUDIO_PATHS } from './audio';

/**
 * Every sound is 22.05kHz: playback cuts everything above 3.2kHz, so a higher rate only
 * makes the download bigger.
 */
it('ships playable PCM WAV files for every configured sound', () => {
  for (const path of Object.values(AUDIO_PATHS)) {
    const file = readFileSync(join(process.cwd(), 'public', path));
    expect(file.toString('ascii', 0, 4)).toBe('RIFF');
    expect(file.toString('ascii', 8, 12)).toBe('WAVE');
    expect(file.readUInt16LE(20)).toBe(1); // PCM
    expect(file.readUInt16LE(22)).toBe(1); // mono
    expect(file.readUInt32LE(24)).toBe(22050);
    expect(file.readUInt16LE(34)).toBe(16);
    expect(file.readUInt32LE(40)).toBe(file.length - 44);
    expect(file.length).toBeGreaterThan(1000);
    expect(file.length).toBeLessThan(400000);
  }
});
