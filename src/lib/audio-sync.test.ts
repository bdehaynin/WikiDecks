// @vitest-environment jsdom
/**
 * lib/audio-sync.test.ts
 * ---------------------------------------------------------------------------
 * Timing of the pack sounds through Web Audio: the rips decode before the
 * flips, a tap resumes the suspended context, and a sound that cannot start
 * on time is dropped instead of bursting out late (the rip that used to play
 * on the next tap, seconds after the pack opened).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as AudioNamespace from './audio';

type AudioModule = typeof AudioNamespace;

const fetched: string[] = [];
const started: string[] = [];
const offsets: (number | undefined)[] = [];
let resumeWorks = true;
let resumeDelayMs = 0;

class FakeBuffer {
  sampleRate = 1000;
  constructor(readonly src: string) {}
  /** 50 ms of silence, then sound: an MP3 as Safari decodes it. */
  getChannelData(): number[] {
    return Array.from({ length: 200 }, (_, index) => (index < 50 ? 0 : 0.5));
  }
}

class FakeSource {
  buffer: FakeBuffer | null = null;
  connect<T>(node: T): T {
    return node;
  }
  addEventListener(): void {}
  start(_when?: number, offset?: number): void {
    if (!(this.buffer instanceof FakeBuffer)) return;
    started.push(this.buffer.src);
    offsets.push(offset);
  }
  stop(): void {}
}

class FakeNode {
  type = '';
  frequency = { value: 0 };
  gain = { value: 1 };
  connect<T>(node: T): T {
    return node;
  }
}

let context: FakeContext | null = null;
class FakeContext {
  state: AudioContextState = 'suspended';
  sampleRate = 44100;
  destination = {};
  constructor() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    context = this;
  }
  resume(): Promise<void> {
    return new Promise((resolve) =>
      setTimeout(() => {
        if (resumeWorks) this.state = 'running';
        resolve();
      }, resumeDelayMs),
    );
  }
  createBuffer(): FakeBuffer {
    return new FakeBuffer('silent');
  }
  createBufferSource(): FakeSource {
    return new FakeSource();
  }
  createBiquadFilter(): FakeNode {
    return new FakeNode();
  }
  createGain(): FakeNode {
    return new FakeNode();
  }
  decodeAudioData(data: { src: string }): Promise<FakeBuffer> {
    return Promise.resolve(new FakeBuffer(data.src));
  }
}

async function load(): Promise<AudioModule> {
  vi.resetModules();
  return import('./audio');
}

async function flush(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  fetched.length = 0;
  started.length = 0;
  offsets.length = 0;
  resumeWorks = true;
  resumeDelayMs = 0;
  context = null;
  window.localStorage.clear();
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal(
    'fetch',
    vi.fn((src: string) => {
      fetched.push(src);
      return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve({ src }) });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pack sound loading order', () => {
  it('fetches the three rips before any flip or sting', async () => {
    const audio = await load();
    audio.preloadPackSounds();
    const rips = [
      audio.AUDIO_PATHS.packRipStandard,
      audio.AUDIO_PATHS.packRipRare,
      audio.AUDIO_PATHS.packRipUltra,
    ];
    expect(fetched).toEqual(rips);
    await flush();
    expect(fetched.slice(0, 3)).toEqual(rips);
    expect(fetched).toContain(audio.AUDIO_PATHS.cardFlipCommon);
    expect(fetched).not.toContain(audio.AUDIO_PATHS.bgm);
    // Each file is fetched once, not again by an HTML5 warmup element.
    expect(new Set(fetched).size).toBe(fetched.length);
  });

  it('lets the 3D pack download first, even when that download fails', async () => {
    for (const end of ['resolve', 'reject'] as const) {
      const audio = await load();
      let settle = { resolve: () => {}, reject: () => {} };
      const pack = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
      audio.warmPackRipSounds(pack);
      await flush();
      expect(audio.packRipSoundsReady()).toBe(false);
      settle[end]();
      await flush();
      expect(audio.packRipSoundsReady()).toBe(true);
    }
  });

  it('reports the rips ready once decoded, and stops waiting after the timeout', async () => {
    const audio = await load();
    expect(audio.packRipSoundsReady()).toBe(false);
    audio.warmPackRipSounds();
    await flush();
    expect(audio.packRipSoundsReady()).toBe(true);

    const slow = await load();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    let done = false;
    void slow.whenPackRipSoundsReady(800).then(() => (done = true));
    await flush(799);
    expect(done).toBe(false);
    await flush(1);
    expect(done).toBe(true);
  });
});

describe('rip timing', () => {
  it('skips the silence some browsers leave at the start of an MP3', async () => {
    const audio = await load();
    audio.warmPackRipSounds();
    await flush();
    window.dispatchEvent(new Event('pointerdown'));
    await flush();
    await audio.playPackOpen('COMMON');
    expect(offsets.at(-1)).toBeCloseTo(0.05);
    // A sound that starts quietly keeps its slow start.
    expect(audio.leadingSilence(new Array(1000).fill(0), 1000)).toBe(0);
  });

  it('plays straight away once a tap has resumed the context', async () => {
    const audio = await load();
    audio.warmPackRipSounds();
    await flush();
    window.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(context?.state).toBe('running');
    await expect(audio.playPackOpen('COMMON')).resolves.toBe(true);
    expect(started).toContain(audio.AUDIO_PATHS.packRipStandard);
  });

  it('drops the rip instead of queueing it when the context stays suspended', async () => {
    resumeWorks = false;
    const audio = await load();
    audio.warmPackRipSounds();
    await flush();
    const result = audio.playPackOpen('COMMON');
    await flush(10);
    await expect(result).resolves.toBe(false);
    expect(started).not.toContain(audio.AUDIO_PATHS.packRipStandard);
  });

  it('drops the rip when the context resumes too late', async () => {
    resumeDelayMs = 400;
    const audio = await load();
    audio.warmPackRipSounds();
    await flush();
    const result = audio.playPackOpen('COMMON');
    await flush(400);
    await expect(result).resolves.toBe(false);
    expect(started).not.toContain(audio.AUDIO_PATHS.packRipStandard);
  });

  it('drops an HTML5 fallback that starts too late', async () => {
    vi.stubGlobal('AudioContext', undefined);
    let paused = false;
    vi.stubGlobal(
      'Audio',
      class {
        volume = 1;
        addEventListener(): void {}
        play(): Promise<void> {
          return new Promise((resolve) => setTimeout(resolve, 600));
        }
        pause(): void {
          paused = true;
        }
      },
    );
    const audio = await load();
    const result = audio.playPackOpen('COMMON');
    await flush(600);
    await expect(result).resolves.toBe(false);
    expect(paused).toBe(true);
  });
});
