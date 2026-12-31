# Pack audio

These are original, procedurally synthesized sounds created for WikiDecks.
They contain no sampled recordings or third-party music.

The recordings (PCM WAV, mono, 16 bit, 22,050 Hz) are in `design/audio`. Players download
the MP3 files here, 9 times smaller. Playback cuts everything above 3,200 Hz
(`LOWPASS_HZ`), so a higher rate only makes the download bigger. To make one again:

    ffmpeg -i design/audio/pack-rip-rare.wav -map_metadata -1 -c:a libmp3lame -q:a 3 \
      public/audio/pack-rip-rare.mp3

(`-q:a 2` for the quiet `bgm-ambient`). Browsers keep these files for a year: give a changed
sound a new name.

Pack tears and card flips are tiered by rarity, so a bigger pull sounds
bigger:

- `pack-rip-standard.mp3` (1.3s): pack tear, nothing above Uncommon inside.
- `pack-rip-rare.mp3` (1.5s): pack tear, best card is Rare or Super Rare.
- `pack-rip-ultra.mp3` (3.3s): pack tear, best card is Ultra Rare or Legendary.
- `card-flip-common.mp3` (0.55s): flip to Common or Uncommon (PC).
- `card-flip-rare.mp3` (0.7s): flip to Rare.
- `card-flip-super-rare.mp3` (1.2s): flip to Super Rare.
- `card-flip-ultra-rare.mp3` (1.9s): flip to Ultra Rare.
- `legendary-reveal.mp3` (3.3s): a soft C-major harmonic chime for Legendary
  reveals, celebratory and deliberately long - the card-turn animation
  lengthens to match it instead of cutting the jingle short.
- `bgm-ambient.mp3`: an eight-second, low-level harmonic loop with a smooth
  envelope at the boundary. Unchanged.

Playback is limited to pack reveals and battles, and controlled by the sound checkbox in
Settings. Background music stops when the page is hidden or sound is muted.
A new one-shot never cuts off a longer one that is still playing - only
muting or leaving the opening stops sounds early.

Battle sounds, 22,050 Hz, made by `scripts/make-battle-sounds.py`:

- `battle-right.mp3` (0.5s): your answer was right.
- `battle-wrong.mp3` (0.5s): your answer was wrong, or too late.
- `battle-hit.mp3` (0.45s): a card took HP.
- `battle-win.mp3` (1.7s): you won.
