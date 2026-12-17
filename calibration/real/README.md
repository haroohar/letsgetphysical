# Real calibration images

The synthetic set in `calibration/generated` only covers the technical checks, and its
images are not real ChatGPT output. This folder is for the rest of the PRD's ~200-image
calibration set: real ChatGPT images, good and bad, including the cases only the
semantic review can catch.

Put image files here and describe each one in `labels.json`:

```json
[
  { "file": "tel-aviv-watercolour.png", "label": "good", "codes": [] },
  { "file": "tel-avv-sign.png", "label": "bad", "codes": ["garbled_text"], "needs_semantic": true,
    "source_prompt": "A watercolour of Tel Aviv beach at sunset with a sign reading 'Tel Aviv'" },
  { "file": "stock-watermark.jpg", "label": "bad", "codes": ["watermark"], "needs_semantic": true },
  { "file": "six-fingers.png", "label": "bad", "codes": ["ai_defect"], "needs_semantic": true },
  { "file": "chat-screenshot.png", "label": "bad", "codes": ["screenshot"], "needs_semantic": true }
]
```

- `label`: `good` (must pass), `bad` (must not pass) or `either` (reported only).
- `codes`: for bad images, the reason codes that should explain the failure.
- `needs_semantic`: skipped when no `OPENAI_API_KEY` is set.
- `source_prompt`: the generating prompt, used by the text check.

Suggested mix: about 80 good ChatGPT images across styles (photo, watercolour, flat
illustration, pixel art, text-heavy posters), and about 10 each of watermarked, logo or
character, garbled text, AI defects, screenshots, and subject cut off.

Only add images you have the rights to keep in this repository.
