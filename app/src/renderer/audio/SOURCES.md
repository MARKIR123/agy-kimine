# Audio Asset Sources

## `purr.ogg`

- **Title**: `File:Whiskers' purr edit.ogg`
- **Original / Upstream**: `File:Whiskers' purr.ogg`
- **Author**: Adam Cuerden (original recording, 2009-07-22); edited by Wikimedia Commons user `X!` (removed "blown out" clipping and trailing meow)
- **Source URLs**:
  - Edited version: https://commons.wikimedia.org/wiki/File:Whiskers%27_purr_edit.ogg (direct file: https://upload.wikimedia.org/wikipedia/commons/7/72/Whiskers%27_purr_edit.ogg)
  - Upstream version: https://commons.wikimedia.org/wiki/File:Whiskers%27_purr.ogg (direct file: https://upload.wikimedia.org/wikipedia/commons/c/c9/Whiskers%27_purr.ogg)
- **License**: Public domain (`PD-self`, Wikimedia Commons `License: pd`, `UsageTerms: Public domain`, `AttributionRequired: false`, `Copyrighted: False`, Own work)
- **Download / Verification Date**: `2026-12-30`
- **Original Format**: Mono Ogg Vorbis, 44.1 kHz, 9.52 s, 316,658 bytes
- **Processing Applied**:
  1. Decoded to mono `float32` at 24 kHz via `ffmpeg`.
  2. Applied zero-phase 2nd-order Butterworth highpass filter at **35 Hz** to remove sub-sonic DC/rumble.
  3. Applied zero-phase 2nd-order Butterworth lowpass filter at **4.2 kHz** to gently soften room/air hiss while preserving natural purr texture.
  4. Trimmed to **`0.40 s – 7.145 s`** (quiet breathing valleys automatically aligned for envelope and low-frequency phase match).
  5. Built a **6.75 s** seamless loop using a **0.72 s** equal-power (`sin`/`cos`) crossfade plus a **6 ms** raised-cosine edge click guard.
  6. Removed DC offset, RMS-normalized (`target_rms = 0.145`, soft-knee limited above `0.62` to `peak_cap = 0.78`).
  7. Encoded as mono Ogg Vorbis (`libvorbis`, 24 kHz, `-q:a 3`): **43,547 bytes** (`42.5 KB`), `6.752 s`, post-decode `RMS = 0.1335`, `Peak = 0.9096`, `DC = 0.00019`, loop wrap delta `0.00025`.
