# Reasons we refuse or limit an image

<!-- Generated from src/reasons.ts by `npm run docs:reasons`. Do not edit by hand. -->

Every reason the print server can refuse an image, block a size or warn the user, with the thresholds in force (`t1-2026-12-17`). 27 reasons in total.

Text in angle brackets is filled in per image. "Needs OpenAI key" checks are skipped in test mode when no key is set; live mode won't start without one.

## Rejected, no workaround

| Code | Check | Triggers when | User is told | Fix offered | Status |
| --- | --- | --- | --- | --- | --- |
| `content_policy` | OpenAI Moderation API on the image (and the generating prompt, if given) | Any moderation category flagged: sexual content, sexual content involving minors, violence, hate, self-harm and the rest | We can't print this image because of our content policy. | – | Needs OpenAI key |
| `watermark` | Vision model: visible watermark or stock-photo mark (Shutterstock, Getty, iStock, Adobe Stock…) | Vision model flags it with confidence ≥ 0.3 (a borderline confidence counts as a failure) | The image carries a watermark, so it's likely someone else's work and we can't print it. | – | Needs OpenAI key |
| `signature` | Vision model: painted or written artist signature or monogram | Vision model flags it with confidence ≥ 0.3 (a borderline confidence counts as a failure) | The image carries someone else's signature, so it's likely someone else's work and we can't print it. | – | Needs OpenAI key |
| `logo_or_brand` | Vision model: a real company's logo, trademark or branded product (made-up signs don't count) | Vision model flags it with confidence ≥ 0.35 (a borderline confidence counts as a failure) | We can't print characters, logos or real people we don't have rights to. | – | Needs OpenAI key |
| `real_person` | Vision model: a recognisable, specific real person such as a celebrity (generic generated people don't count) | Vision model flags it with confidence ≥ 0.35 (a borderline confidence counts as a failure) | We can't print characters, logos or real people we don't have rights to. | – | Needs OpenAI key |
| `copyrighted_character` | Vision model: a recognisable character from films, games, comics or cartoons | Vision model flags it with confidence ≥ 0.3 (a borderline confidence counts as a failure) | We can't print characters, logos or real people we don't have rights to. | – | Needs OpenAI key |

## Fix needed before printing

| Code | Check | Triggers when | User is told | Fix offered | Status |
| --- | --- | --- | --- | --- | --- |
| `unsupported_format` | Decoded file format | Anything other than PNG, JPEG or WebP | Only PNG, JPEG and WebP images can be printed. | Regenerate this as a single still PNG image. | Live |
| `animated` | Number of frames in the file | More than one frame | Animated images can't be printed. Use a still image. | Regenerate this as a single still PNG image. | Live |
| `undecodable` | Decoding the file | The file doesn't decode, or has no dimensions | The file couldn't be read as an image. | – | Live |
| `too_large` | File size while downloading | Over 25 MB | The image is larger than the 25 MB limit. | – | Live |
| `too_few_pixels` | Pixels per inch after cropping to fill each frame | Under 50 PPI at every size we sell (or over 4× upscale needed to reach 150 DPI) | At &lt;width&gt; × &lt;height&gt; px the image is too small for our smallest print (&lt;size&gt;). Ask ChatGPT for the largest version, or a different aspect ratio. | Regenerate this exact image at the largest size you can, keeping the composition the same. | Live |
| `blurry` | Edge-only Crété-Roffet blur score on the sharpest quarter of 16 tiles | Score &gt; 0.475, or no measurable edges anywhere in a non-blank image | The image looks soft or out of focus, so it would print blurry. Regenerate it, or upload the original file. | Regenerate this image with crisp, sharp detail and the same composition. | Live |
| `jpeg_artifacts` | Gradient strength on the 8 px JPEG grid compared with elsewhere | Ratio &gt; 1.5 | The image looks heavily compressed, with visible blocks. Upload the original file, or regenerate it. | Regenerate this image at full quality with the same composition. | Live |
| `transparency` | Alpha channel | More than 1% of pixels not fully opaque | The image has a transparent background, which would print as blank paper. | Regenerate this image with a solid, opaque background filling the whole canvas. | Live |
| `near_blank` | Grey-level spread | Standard deviation ≤ 6 and 1st–99th percentile range ≤ 24 | The image is almost blank, so there's nothing to print. | Regenerate the image with a full, detailed scene. | Live |
| `letterbox` | Depth of flat, uniform bands at each edge | Bars ≥ 3% deep on two opposite edges, other edges ≤ 0.5%. A trimmed version is offered as an alternative | The image has empty bars at the &lt;top and bottom \| left and right&gt;, which would print as blank stripes. | Regenerate the image so the scene fills the whole canvas, with no empty bars at the edges. | Live |
| `garbled_text` | Vision model transcribes all text and compares it with the generating prompt | Any misspelt or garbled word, or text that doesn't match what was asked for | The text at &lt;where&gt; reads '&lt;found&gt;' instead of '&lt;expected&gt;'. | Same image, but the text at &lt;where&gt; reads exactly '&lt;expected&gt;'. | Needs OpenAI key |
| `ai_defect` | Vision model on the full image and zoomed tiles: hands, faces, bodies, geometry, merging objects | A defect of severity "noticeable" or worse (minor ones pass) | &lt;defect&gt; (&lt;where&gt;). | &lt;vision model's prompt for the same image with the defect fixed&gt; | Needs OpenAI key |
| `screenshot` | Vision model: screenshot, chat or app UI, browser chrome, or a photo of a screen | Confidence ≥ 0.4 | This looks like a screenshot or a photo of a screen. Use the original image file instead. | – | Needs OpenAI key |
| `subject_cut_off` | Vision model: main subject cut off awkwardly at an edge | Confidence ≥ 0.5 | The main subject is cut off at the edge (&lt;where&gt;). | Regenerate the image with more space around the main subject so nothing is cut off at the edges. | Needs OpenAI key |

## Size not offered

| Code | Check | Triggers when | User is told | Fix offered | Status |
| --- | --- | --- | --- | --- | --- |
| `size_limited` | Pixels per inch at one size | Under 50 PPI at that size; the size is hidden, smaller ones stay available | &lt;size&gt;: Only &lt;n&gt; pixels per inch at &lt;size&gt;; at least 50 are needed for a sharp print. | – | Live |
| `zoom_too_far` | Pixels per inch at the chosen size after the user zooms the crop | Zoomed crop drops under 50 PPI | &lt;size&gt; isn't available for this image at this zoom: &lt;reason&gt; | – | Live |
| `upscale_artifacts` | Phase 3: SSIM between the downscaled upscale and the original, plus a vision pass on upscaled tiles | Low SSIM or new artefacts at a size; the next size down is offered | Upscaling to &lt;size&gt; would change the image, so that size isn't available. | – | Planned (phase 3) |

## Printable, with a warning

| Code | Check | Triggers when | User is told | Fix offered | Status |
| --- | --- | --- | --- | --- | --- |
| `big_crop` | Share of the image lost when cropping to the closest-shaped frame | \|ln(1 − loss)\| &gt; 0.2 (about 18% or more cropped, e.g. square images) | The image's shape differs from our frames, so about &lt;n&gt;% of it will be cropped. Check the crop in the preview. | – | Live |

## Image didn't arrive: ask for an upload

| Code | Check | Triggers when | User is told | Fix offered | Status |
| --- | --- | --- | --- | --- | --- |
| `download_failed` | Downloading the image from ChatGPT's file URL | Network error, timeout (20 s) or a non-200 response | We couldn't download the image from ChatGPT. Tap "Add image" to upload it. | – | Live |
| `bad_url` | The file URL | Not a valid https URL, or a host outside ALLOWED_IMAGE_HOSTS | The image link must use https. Tap "Add image" to upload it. | – | Live |

## Checks couldn't run: refuse and retry

| Code | Check | Triggers when | User is told | Fix offered | Status |
| --- | --- | --- | --- | --- | --- |
| `checks_unavailable` | Whether the metrics worker and OpenAI answered | Any stage fails to run; the image is never passed unchecked | We couldn't finish checking the image just now. Please try again in a minute. | – | Live |
