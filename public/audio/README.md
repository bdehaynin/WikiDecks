# Pack audio

These are original, procedurally synthesized sounds created for WikiDecks.
They contain no sampled recordings or third-party music. PCM WAV, mono,
16 bit, 22,050 Hz. The Packs page loads the tears up front, and playback cuts everything
above 3,200 Hz (`LOWPASS_HZ`), so a higher rate only doubles the download.

Pack tears and card flips are tiered by rarity, so a bigger pull sounds
bigger:

- `pack-rip-standard.wav` (1.3s): pack tear, nothing above Uncommon inside.
- `pack-rip-rare.wav` (1.5s): pack tear, best card is Rare or Super Rare.
- `pack-rip-ultra.wav` (3.3s): pack tear, best card is Ultra Rare or Legendary.
- `card-flip-common.wav` (0.55s): flip to Common or Uncommon (PC).
- `card-flip-rare.wav` (0.7s): flip to Rare.
- `card-flip-super-rare.wav` (1.2s): flip to Super Rare.
- `card-flip-ultra-rare.wav` (1.9s): flip to Ultra Rare.
- `legendary-reveal.wav` (3.3s): a soft C-major harmonic chime for Legendary
  reveals, celebratory and deliberately long - the card-turn animation
  lengthens to match it instead of cutting the jingle short.
- `bgm-ambient.wav`: an eight-second, low-level harmonic loop with a smooth
  envelope at the boundary. Unchanged.

Playback is limited to pack reveals and battles, and controlled by the sound checkbox in
Settings. Background music stops when the page is hidden or sound is muted.
A new one-shot never cuts off a longer one that is still playing - only
muting or leaving the opening stops sounds early.

Battle sounds, 22,050 Hz, made by `scripts/make-battle-sounds.py`:

- `battle-right.wav` (0.5s): your answer was right.
- `battle-wrong.wav` (0.5s): your answer was wrong, or too late.
- `battle-hit.wav` (0.45s): a card took HP.
- `battle-win.wav` (1.7s): you won.
