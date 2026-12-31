"""Makes the four battle sounds in design/audio (22,050 Hz, 16 bit, mono WAV).

Original synthesis, no samples. Run: python3 scripts/make-battle-sounds.py (needs numpy),
then make the MP3 files as public/audio/README.md says.
"""

import wave
from pathlib import Path

import numpy as np

RATE = 22_050
OUT = Path(__file__).resolve().parent.parent / "design" / "audio"


def tone(freq, start, length, total, level=1.0, partials=(1.0, 0.35, 0.12), decay=5.0):
    """A soft bell: a few harmonics with a quick attack and an exponential fade."""
    t = np.arange(int(length * RATE)) / RATE
    body = sum(a * np.sin(2 * np.pi * freq * (n + 1) * t) for n, a in enumerate(partials))
    body *= np.minimum(1, t / 0.006) * np.exp(-decay * t / length)
    out = np.zeros(int(total * RATE))
    at = int(start * RATE)
    out[at : at + len(body)] += level * body[: len(out) - at]
    return out


def save(name, sound):
    fade = int(0.02 * RATE)
    sound[-fade:] *= np.linspace(1, 0, fade)
    pcm = (sound / np.abs(sound).max() * 0.85 * 32767).astype("<i2")
    with wave.open(str(OUT / name), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(pcm.tobytes())


# Right answer: two quick rising notes (E5, B5).
save("battle-right.wav", tone(659.3, 0, 0.25, 0.5) + tone(987.8, 0.09, 0.41, 0.5))

# Wrong answer: two low falling notes (E4, C4), round rather than harsh.
save(
    "battle-wrong.wav",
    tone(329.6, 0, 0.22, 0.5, partials=(1, 0.2)) + tone(261.6, 0.13, 0.37, 0.5, partials=(1, 0.2)),
)

# Hit: a falling thump with a short burst of filtered noise on top.
t = np.arange(int(0.45 * RATE)) / RATE
pitch = 55 + 130 * np.exp(-t * 22)
thump = np.sin(2 * np.pi * np.cumsum(pitch) / RATE) * np.exp(-t * 9)
noise = np.convolve(np.random.default_rng(7).standard_normal(len(t)), np.ones(9) / 9, "same")
save("battle-hit.wav", thump + 0.9 * noise * np.exp(-t * 38))

# Win: a C major arpeggio that ends on a held chord.
win = sum(tone(f, i * 0.11, 0.5, 1.7, 0.7) for i, f in enumerate((523.3, 659.3, 784.0)))
win = win + sum(tone(f, 0.33, 1.37, 1.7, 0.55, decay=4) for f in (523.3, 659.3, 784.0, 1046.5))
save("battle-win.wav", win)
