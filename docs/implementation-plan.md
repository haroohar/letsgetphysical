# Let’s Get Physical: implementation plan

From today's setup (requests saved, nothing charged) to paid orders that Prodigi prints and ships. Each phase is built and tested on Stripe's test mode and Prodigi's sandbox, so no real money moves until Phase 5.

The customer journey this plan builds is on the storyboard canvas: https://claude.ai/artifact/1eVGvteGDw5gJX5UWzN2Qk

| # | Step in the storyboard | Built in |
| --- | --- | --- |
| 1 | The request | Today's server, with instructions updated in 2a |
| 2 | Picture 1: enhanced quietly, with price and true size | **2a** (and prices from 2) |
| 3 | Compare sizes and frames | 2a |
| 4 | Picture 2: the chat suggests a wall photo and draws an illustration | 2a (instructions only; the chat app draws it) |
| 5 | Confirm and get the payment link | 2 |
| 6 | Payment page (Stripe) | 2 |
| 7 | After payment: thank-you page, then email only | 3 |
| 8 | Shipped and delivered | 3 |
| If 1–5 | When things go wrong: too small, payment problems, company workspace, no wall picture, budget reached | 2a, 2, 3 and 4 |
| Phone | Picture 1 and payment on a phone | 2a and 4 |

**Status:** today the server has `get_price` and `request_print`, saves requests to Vercel Blob, and charges nothing. No phase below has started.

---

## Every step, in order

**You** = something I need from you. **Me** = I build or run it. Each step needs the ones before it, unless it says it can run in parallel.

### Phase 0: set-up
1. **You:** say whether your Stripe account is ready, or create one (test mode is enough).
2. **You:** create a fal.ai account, add about $10 of credit and create an API key.
3. **Me:** open the secure form for the fal.ai key. **You:** paste the key there, never in the chat.
4. **You:** choose a support email.
5. **You:** say whether you own a domain for the store.
6. **You:** decide the margin, or say "use your round prices".
7. **You:** decide the countries you ship to and the currency (recommendations are in Phase 0 below). The store name is decided: Let’s Get Physical.

### Phase 1: order records (can start right after step 1)
8. **Me:** propose adding the Neon database in Vercel. **You:** approve it.
9. **You:** choose the admin password, or let me generate one.
10. **Me:** build the orders table, save requests to it, move the existing `order.json` files into it and delete them, then build `/admin`.
11. **You:** open `/admin` and check that your test requests show every detail.

### Phase 2a: enhance, quality check and preview
12. **Me:** run the upscaler test (Topaz vs Recraft Crisp) and put the blind A/B close-ups on the canvas.
13. **You:** send 5–10 real images people might print (optional; otherwise I pick some).
14. **You:** judge the blind comparison and pick A or B.
15. **You:** confirm or change the 2a decisions: sharpness ratings, warning override, per-user cap, per-person links and daily budget.
16. **Me:** build the upscale step with the fingerprint cache, caps, budget and fallback.
17. **Me:** build the quality checks.
18. **Me:** build `preview_print` (Picture 1), and add the Picture 2 instructions.
19. **You:** try it in ChatGPT and tell me what to change in Picture 1.

### Phase 2: payment (Stripe test mode)
20. **You:** in Stripe, set the business name, logo, colour and support email.
21. **Me:** open the secure form for the Stripe **test** keys. **You:** paste them there.
22. **You:** decide the phone number and promo-code options (recommendations below).
23. **Me:** build `create_checkout`, the payment page, the webhook and the paid-order email to you.
24. **You:** pay with the test card `4242 4242 4242 4242` from ChatGPT, then check the order in `/admin` and the email.

### Phase 3: fulfilment (Prodigi sandbox)
25. **You:** create a Resend account and verify your domain (I'll give you the DNS records).
26. **Me:** open the secure form for the Resend key. **You:** paste it there.
27. **You:** decide approve-first mode, the cancellation window and who handles damaged prints.
28. **Me:** build sending to Prodigi, the automatic refund, status updates, the four customer emails, the support inbox and the admin actions.
29. **You:** approve one test order in `/admin` and follow it to "shipped" with tracking.

### Phase 4: the ChatGPT card
30. **Me:** show two designs for the card. **You:** pick one.
31. **Me:** build the card, update the instructions and update the PDF guide.
32. **You:** test it in your personal ChatGPT.
33. **You:** test it in the company workspace (or ask its admin to allow `create_checkout` there).

### Testing and safety
34. **Me:** set up the staging copy, the scripted test-card runs, the chat tests, spending limits, the daily check and alerts.
35. **You:** confirm the spending limits ($300 per order, 10 orders a day).
36. **You:** read the test report and give the go-ahead.

### Phase 5: go live
37. **Me:** draft the terms of sale, refund policy and privacy note. **You:** have a lawyer check them.
38. **You:** ask an accountant where you must collect sales tax or VAT.
39. **You:** activate Stripe (business details and bank account).
40. **Me:** open the secure form for the **live** Stripe keys. **You:** paste them there.
41. **You:** add a billing card at Prodigi.
42. **Me:** open the secure form for the **live** Prodigi key. **You:** paste it there.
43. **You:** turn on two-factor sign-in at Vercel, Stripe, Prodigi, fal.ai and Resend.
44. **Me:** switch to live keys, connect the domain, issue new private connector links, add a proper admin login and turn on Stripe Tax.
45. **You:** place a real order to yourself for the smallest print, and judge the print that arrives.
46. **Me:** refund one real order end to end. **You:** confirm the refund arrives.
47. **You:** give the connector links to 5–10 friends, and approve their orders in `/admin`.
48. **You:** after 20 orders or 2 weeks with no problems, tell me to switch off approve-first mode and open it up.

The phases below give the details, the options and my recommendation for each decision.

---

## Decisions already made

- **Customer data is critical.** Every order must have the customer's name, email, address and what they bought.
- **Two pictures before payment:**
  - **Picture 1** is the real print, drawn by our server without AI. It is the promise of what gets printed.
  - **Picture 2** shows the print on the customer's wall. The chat app draws it with its own image generator from a photo of their wall, and it is labelled as an illustration. We never change the artwork, and the wall photo never reaches our server.
- **Upscaling:** use AI upscaling, but only when the image is too small for the chosen size.
- **Usage caps before purchase:** use image fingerprints, ChatGPT's anonymous user ID, per-person connector links and a daily budget (details in Phase 2a).
- **Store name:** Let’s Get Physical.
- **No web or stock images** are ever shown as the artwork. This rule is already in the server's instructions.

---

## Phase 0: Set-up and decisions (you, about 1 hour)

**Goal:** everything needed before building starts.

**Your items**
- [ ] Create a **Stripe account**, or confirm you have one. Test mode is enough for now.
- [ ] Create a **fal.ai** account with about $10 of credit and an API key, for the upscaler. I'll ask for the key through a secure form, never in the chat.
- [ ] Choose a **support email** that customers will see.
- [ ] Tell me whether you own a **domain** for the store. You'll need one for emails and the go-live.

**Decisions**
| Decision | Options | My recommendation |
| --- | --- | --- |
| Margin | % on top of Prodigi, a fixed $ per print, or round prices | Round prices per size (e.g. $89 / $109 / $139), shipping included |
| Who collects the address | A: the Stripe page · B: the chat | A |
| Currency | USD only · several | USD only for now |
| Where you ship | Everywhere Prodigi ships · a list | Start with the US, UK, EU and Israel |

---

## Phase 1: Order records and privacy (me, about 1 day)

**Goal:** a private place for orders, and no personal data in public files.

**What I build**
- A **database** (Neon Postgres, added through Vercel) with an orders table: customer, address, items, money, status history and references.
- `request_print` saves to the database; Blob keeps only images.
- **Remove the public `order.json` files**, including the existing ones, after moving them into the database.
- **An `/admin` page** behind a password: the order list with thumbnails, customer, address, items and status, plus search and CSV export.

**Your items**
- [ ] Approve adding the database in Vercel.
- [ ] Choose the admin password, or let me generate one.

**Decisions**
| Decision | My recommendation |
| --- | --- |
| How you log in to the admin page | One password now; a proper login (e.g. Google sign-in) before launch |
| How long to keep unpaid drafts | Delete after 30 days |

**Done when:** `/admin` shows the test requests with every detail, and no order file is public.

---

## Phase 2a: Enhance, quality check and preview (me, about 3 days)

**Goal:** the customer sees exactly what will be printed, and it looks good, before they pay. This covers storyboard steps 2–4.

### Enhance for print (AI upscaling, quietly inside storyboard step 2)

**What I build**
- **Measure first:** work out pixels per inch (ppi) for the chosen size. An image that is already sharp enough, such as a camera photo, skips this step.
- **Upscale once, 3×,** to the largest size the image could need, using **Topaz through fal.ai** (about $0.08 per image, to be confirmed by the test below).
  - Your 1254 px test image goes from about 46 ppi to about 137 ppi at 50×70.
- **Fingerprint cache:** the result is stored under a hash of the image. Changing the size, frame or fit, reopening the preview or the chat reuses it for free.
- **Faithfulness checks:** keep the original, and flag the result if faces or text came out distorted. If they did, fall back to the original and offer a smaller size.
- **Quiet for the customer:** while it runs the chat shows "Enhancing your image for print…"; afterwards Picture 1 just carries an "Enhanced for print" label.
- **The printed file:** a paid order sends Prodigi the enhanced file, and the order records which file was used.

**Caps, because anyone can use it before paying**
1. **Never pay twice for the same image:** the fingerprint cache ties cost to distinct images, not clicks.
2. **Per user:** at most 10 new images upscaled per day per ChatGPT anonymous user ID (`openai/subject`), when ChatGPT sends one.
3. **Per link:** one connector link per person or partner for the invite-only launch. Any single link can be capped or switched off.
4. **Daily budget:** $10 a day in total. Once that's spent, previews use the original image with plain enlarging, the AI upscale runs only for paid orders, and you get an email.
5. **Only when needed:** no upscale for images that are big enough or that fail other checks, and none until a size is chosen.

**Worst case:** a normal customer costs about $0.08, abuse from one account about $0.80 a day, and abuse across many accounts stops at the $10 budget.

**The upscaler test (first task, once the fal.ai key is in)**
- Run Topaz and Recraft Crisp (about $0.004) on 5–10 images (AI images, phone photos, faces, text) at 30×40 and 50×70.
- Show you the close-ups blind on the canvas, labelled A and B. If you can't tell them apart, we use the cheaper one.
- Record the real speed and cost, and put the winning close-up into storyboard step 2.

### Quality check (storyboard step 2)

**What I build:** checks that run on every image and are stored with the order, so you can see what the customer was shown.

| Check | What the customer sees |
| --- | --- |
| **Sharpness per size,** measured on the enhanced image | A rating for each size: Excellent / Very good / Good / "may look soft" / blocked, with a smaller size suggested |
| **Crop loss** | The crop is visible in Picture 1. If it removes more than about 25%, we suggest "Whole image". |
| **Blur or focus** | "This photo looks out of focus" |
| **Heavy compression** | A warning and a request for the original file |
| **Too dark or washed out** | "Prints usually come out a little darker" |
| **Text or faces near the edge** | A warning and a nudge toward "Whole image" |
| **Screenshots, tiny or odd shapes** | Blocked, with an explanation |

Code from the first version (commit `ebf2e7c`) is reused where it still fits.

### Picture 1: the real print (storyboard steps 2–3)

**What I build**
- A **`preview_print` tool**, drawn with sharp and no AI. It shows the image cropped exactly as Prodigi will crop it, in the chosen frame at true proportions, with a shadow.
- Shows "crop to fill" and "Whole image", and both frame colours.
- **Price and quality on every size** from the first preview, with delivery to the country the chat app suggests (or the chat asks).
- **True-scale view:** the framed print above a 2-metre sofa, drawn in code, so the customer can judge the size.
- **"Enhanced for print"** label, with the before/after close-up behind a "See the difference" link.
- `get_price` returns the price together with the preview and quality results.
- Picture 1 is reused on the Stripe page (Phase 2) and in the ChatGPT card (Phase 4).

### Picture 2: in their living room (storyboard step 4)

**What I build (instructions only):** after the customer picks a frame, the chat suggests once: "Take a photo of the wall where you'd like to hang it, with the sofa or furniture below in the picture, and tell me roughly how wide it is." Then it draws an illustration with its own image generator. Chat apps that can't draw fall back to the true-scale sofa view and a tip to mark the size on the wall.
- It is always labelled "Illustration only: size and details are approximate", and Picture 1 remains the promise.
- Chat apps that can't generate images skip this step.
- Nothing is stored on our server.

### Phase 2a decisions

| Decision | My recommendation |
| --- | --- |
| Upscaler | Topaz on fal.ai, unless the blind test shows Recraft Crisp is as good |
| Sharpness ratings (on the enhanced image) | 200+ ppi Excellent, 150–199 Very good, 120–149 Good, 100–119 "may look soft", under 100 blocked |
| Can the customer override a warning | Yes for warnings ("print anyway"), no for blocks |
| Per-user cap | 10 new images per day |
| One link for everyone, or one per person | One per person or partner for the invite-only launch |
| Daily upscaling budget | $10 a day at launch, raised as orders grow |
| When the budget is reached | Preview from the original; upscale only for paid orders |
| Prints that disappoint anyway | Reprint or refund once per order |

**Your items**
- [ ] Add the fal.ai key through the secure form.
- [ ] Judge the blind upscaler comparison.
- [ ] Send 5–10 real images people might print, to tune the limits.
- [ ] Review Picture 1 and tell me what to change.

**Done when:**
- In ChatGPT, a small AI image is enhanced once and Picture 1 shows the right crop, frame and quality ratings.
- Changing the size or frame costs nothing extra.
- The caps and budget fallback work in tests.

---

## Phase 2: Payment (me, about 1–2 days, Stripe test mode)

**Goal:** a customer can pay from the chat (storyboard steps 5–6).

**What I build**
- `get_price` returns your price (Prodigi cost plus margin) and hides Prodigi's cost.
- **`create_checkout`** replaces `request_print`:
  - saves the image, the enhanced file and a draft order
  - creates a **Stripe payment page** at the price our server calculated, shown next to Picture 1, with the address collected there and locked to the quoted country
  - returns the link, which expires after 24 hours
- **Stripe webhook:** checks the signature and the amount, records the customer, address, amount and payment ID, and marks the order "paid".
- **An email to you** for each paid order. The customer gets Stripe's receipt.

**Your items**
- [ ] Add the Stripe **test** keys through the secure form.
- [ ] Set the business name, logo, colour and support email in Stripe.
- [ ] Pay with the test card `4242 4242 4242 4242` from ChatGPT and find the order in `/admin`.

**Decisions**
| Decision | My recommendation |
| --- | --- |
| Phone number on the payment page | Collect it, optional for the customer |
| Sales tax | Turn on Stripe Tax in Phase 5 |
| Promo codes | Allow them |

**Done when:** a test payment in ChatGPT produces a complete paid order in `/admin`, plus an email to you.

---

## Phase 3: Fulfilment (me, about 1–2 days, Prodigi sandbox)

**Goal:** paid orders reach Prodigi and status flows back (storyboard steps 7–8).

**What I build**
- **Send each paid order to Prodigi** with the enhanced image, address and items, with an idempotency key so it can never be sent twice.
- **If Prodigi rejects an order, refund automatically** and alert you.
- **Prodigi status callbacks:** in production, shipped with tracking, cancelled. The history shows in `/admin`.
- **After payment, everything is by email; nothing continues in the chat.** The thank-you page says so, and the server's instructions tell the chat not to follow up on orders. Four customer emails go out through Resend, each with the order number and a reply address:
  1. Order confirmed: sent right after payment.
  2. Being made: sent when Prodigi starts production.
  3. On its way: sent when it ships, with tracking.
  4. Delivered: sent on delivery, with "reply with a photo if anything is wrong".
- **Support inbox:** replies to any email reach you.
- **Admin actions:** approve, refund, cancel (while Prodigi still allows it) and resend an email.

**Your items**
- [ ] Create a Resend account and verify your domain.
- [ ] Follow one test order through to "shipped" in the sandbox.

**Decisions**
| Decision | My recommendation |
| --- | --- |
| Send automatically or after approval | **You approve** each order in `/admin` for the first weeks |
| Customer cancellation window | Until Prodigi starts production |
| Damaged or wrong prints | You handle them through the support email; Prodigi reprints damaged items |

**Done when:** a test order goes from paid, to sent to Prodigi, to shipped with tracking, and the emails arrive.

---

## Phase 4: The ChatGPT card (me, about 1 day)

**Goal:** a clean, trustworthy flow inside the chat.

**What I build**
- **Our own card in ChatGPT** (Apps SDK). It shows the enhanced close-ups, Picture 1, size and frame buttons, the quality rating, the price and a **Pay** button.
- Updated tool descriptions and instructions for the full flow.
- An updated PDF setup guide.

**Your items**
- [ ] Test in your personal ChatGPT and your company workspace, where an admin must allow `create_checkout`.

**Decisions**
| Decision | My recommendation |
| --- | --- |
| Look of the card | Match your brand from Phase 0; I'll show two options |

---

## Testing and safety (me, about 2 days, before go-live)

**Goal:** catch every money problem before real customers do.

**Automatic tests on every change** (no phase is done without them):
- prices
- crop and frame calculations
- the quality limits
- the upscale cache, caps and budget fallback
- order status rules
- webhook signature, duplicates and amount
- the refund when Prodigi rejects an order
- "golden" preview images

**Other layers:**
- **Staging copy:** a separate server that only holds test and sandbox keys, with scripted runs through Stripe's test cards (declined, 3-D Secure, refund, dispute).
- **Chat tests:** 20–30 scripted conversations in ChatGPT and another chat app. They check that the model asks before acting, never invents details, shows Picture 1, quotes the right price and never shows web images.
- **Permanent guards:**
  - the price is always calculated by our server
  - test and live keys can't be mixed
  - spending limits ($300 per order and 10 orders a day at first)
  - approve-first mode
  - a daily check that Stripe, Prodigi and the database agree
  - alerts

---

## Phase 5: Go live (both, about 1 day plus your paperwork)

**Your items**
- [ ] Legal pages: terms of sale, refund policy and privacy note. I draft them; a lawyer checks.
- [ ] Sales tax or VAT: check with an accountant, then turn on Stripe Tax.
- [ ] Activate Stripe and add the **live** keys through the secure form.
- [ ] Add a billing card at Prodigi and the **live** API key.
- [ ] Turn on two-factor sign-in at Vercel, Stripe, Prodigi and fal.ai.

**Steps**
1. A real order to yourself, the smallest print, then judge the print that arrives.
2. Refund one real order, end to end.
3. 5–10 invited friends, with approve-first mode on.
4. Open it up after a week with no problems from the daily check, then switch off approve-first mode.

**What I do:** switch to live keys, connect the domain, issue new private connector links, set up alerts and a proper admin login.

**Decisions**
| Decision | My recommendation |
| --- | --- |
| Who can use it at launch | Invite-only first |
| How long approve-first mode lasts | Until 20 orders or 2 weeks with no problems |
| Listing in ChatGPT's app directory | Later; it needs OpenAI's review |

---

## Later

- Payment inside the chat, through OpenAI's checkout, once available.
- More products, sizes and currencies.
- Reminder emails for unpaid checkouts (needs consent).

**Total:** about 8–10 working days of building, plus your accounts and paperwork.
