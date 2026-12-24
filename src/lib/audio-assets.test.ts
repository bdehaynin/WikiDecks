import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AUDIO_PATHS } from './audio';

/**
 * Every rarity-tiered one-shot is an original 44.1kHz recording; the ambient
 * loop and the short battle sounds are 22.05kHz.
 */
it('ships playable PCM WAV files for every configured sound', () => {
  for (const [name, path] of Object.entries(AUDIO_PATHS)) {
    const file = readFileSync(join(process.cwd(), 'public', path));
    expect(file.toString('ascii', 0, 4)).toBe('RIFF');
    expect(file.toString('ascii', 8, 12)).toBe('WAVE');
    expect(file.readUInt16LE(20)).toBe(1); // PCM
    expect(file.readUInt16LE(22)).toBe(1); // mono
    expect(file.readUInt32LE(24)).toBe(name === 'bgm' || name.startsWith('battle') ? 22050 : 44100);
    expect(file.readUInt16LE(34)).toBe(16);
    expect(file.readUInt32LE(40)).toBe(file.length - 44);
    expect(file.length).toBeGreaterThan(1000);
    expect(file.length).toBeLessThan(400000);
  }
});
