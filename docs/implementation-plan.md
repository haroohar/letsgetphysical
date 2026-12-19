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
4. **You:** choose a support email, and the email address where you want order emails, alerts and the daily summary.
5. **You:** create a free Resend account (it sends all our emails). Emails to your own address work straight away; your domain is verified later, in Phase 3.
6. **Me:** open the secure form for the Resend key. **You:** paste it there.
7. **You:** say whether you own a domain for the store.
8. **You:** decide the margin, or say "use your round prices".
9. **You:** decide the countries you ship to and the currency (recommendations are in Phase 0 below). The store name is decided: Let’s Get Physical.
10. **You:** choose the payment provider. Stripe doesn't support businesses in Israel; PayPal is the recommended alternative (see Phase 0).

### Phase 1: order records and monitoring (can start right after step 1; the emails need step 6)
11. **Me:** propose adding the Neon database in Vercel. **You:** approve it.
12. **You:** choose the admin password, or let me generate one.
13. **Me:** build the orders table, save requests to it, move the existing `order.json` files into it and delete them, then build `/admin`.
14. **Me:** build logging and usage tracking: every request logged, connections and unique people counted, a **Stats** page in `/admin`, error alerts and the daily summary email.
15. **You:** open `/admin` and check that your test requests show every detail.
16. **You:** connect from ChatGPT, use a tool, and check that the Stats page counts you once. Confirm the daily summary email arrives the next morning.

### Phase 2a: enhance, quality check and preview
17. **Me:** run the upscaler test (Topaz vs Recraft Crisp) and put the blind A/B close-ups on the canvas.
18. **You:** send 5–10 real images people might print (optional; otherwise I pick some).
19. **You:** judge the blind comparison and pick A or B.
20. **You:** confirm or change the 2a decisions: sharpness ratings, warning override, per-user cap, per-person links and daily budget.
21. **Me:** build the upscale step with the fingerprint cache, caps, budget and fallback, logging the cost of every upscale and emailing you at 80% and 100% of the daily budget.
22. **Me:** build the quality checks.
23. **Me:** build `preview_print` (Picture 1), and add the Picture 2 instructions.
24. **You:** try it in ChatGPT and tell me what to change in Picture 1.

### Phase 2: payment (Stripe test mode)
25. **You:** in Stripe, set the business name, logo, colour and support email.
26. **Me:** open the secure form for the Stripe **test** keys. **You:** paste them there.
27. **You:** decide the phone number and promo-code options (recommendations below).
28. **Me:** build `create_checkout`, the payment page, the webhook, the **new-order email to you** with every detail, and the payment alerts.
29. **You:** pay with the test card `4242 4242 4242 4242` from ChatGPT, then check the order in `/admin`, the new-order email, and that the Stats page shows the purchase in the funnel.

### Phase 3: fulfilment (Prodigi sandbox)
30. **You:** verify your domain in Resend, so customer emails come from your address (I'll give you the DNS records).
31. **You:** decide approve-first mode, the cancellation window and who handles damaged prints.
32. **Me:** build sending to Prodigi, the automatic refund, status updates, the four customer emails, the support inbox and the admin actions, plus alerts for rejected, stuck and refunded orders and for customer emails that bounce.
33. **You:** approve one test order in `/admin` and follow it to "shipped" with tracking.

### Phase 4: the ChatGPT card
34. **Me:** show two designs for the card. **You:** pick one.
35. **Me:** build the card, update the instructions and update the PDF guide.
36. **You:** test it in your personal ChatGPT.
37. **You:** test it in the company workspace (or ask its admin to allow `create_checkout` there).

### Testing and safety
38. **Me:** set up the staging copy, the scripted test-card runs, the chat tests, spending limits, the daily check and the health check address for uptime monitoring.
39. **You:** create a free uptime-monitor account (UptimeRobot or Better Stack) and add the health check address I give you, so you hear within minutes if the service goes down.
40. **Me:** run an alert fire drill: trigger every alert once on staging. **You:** confirm each email arrives and is clear.
41. **You:** confirm the spending limits ($300 per order, 10 orders a day).
42. **You:** read the test report and give the go-ahead.

### Phase 5: go live
43. **Me:** draft the terms of sale, refund policy and privacy note. **You:** have a lawyer check them.
44. **You:** ask an accountant where you must collect sales tax or VAT.
45. **You:** activate Stripe (business details and bank account).
46. **Me:** open the secure form for the **live** Stripe keys. **You:** paste them there.
47. **You:** add a billing card at Prodigi.
48. **Me:** open the secure form for the **live** Prodigi key. **You:** paste it there.
49. **You:** turn on two-factor sign-in at Vercel, Stripe (or PayPal), Prodigi, fal.ai, Resend and the uptime monitor.
50. **Me:** switch to live keys, connect the domain, issue new private connector links (one per invitee, named, so the Stats page shows who connected), add a proper admin login and turn on Stripe Tax. Stats and alerts start fresh on live data; test data is kept apart.
51. **You:** place a real order to yourself for the smallest print, and judge the print that arrives.
52. **Me:** refund one real order end to end. **You:** confirm the refund arrives.
53. **You:** give the connector links to 5–10 friends, and approve their orders in `/admin`.
54. **You:** after 20 orders or 2 weeks with no problems, tell me to switch off approve-first mode and open it up.
55. **Me:** switch the summary email from daily to weekly once things are steady, if you want, and add a monthly report.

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
- **Monitoring:** an email to you for every purchase, and counts of how many people connect and how many different people actually use the service (people, not number of uses). Details in “Logging and monitoring” below.
- **No web or stock images** are ever shown as the artwork. This rule is already in the server's instructions.

---

## Logging and monitoring (built across the phases)

**Goal:** you always know what's happening, without looking for it. Every purchase reaches your inbox, problems reach you within minutes, and one page answers "how many people connected, and how many actually used it?"

### What we count

| Measure | What it means | How it's counted |
| --- | --- | --- |
| **People connected** | People who added Let’s Get Physical to their chat app | Each time a chat app connects it loads our list of tools. We record which connector link it used and which chat app it was (ChatGPT, Claude…). With one link per person this is an exact count of people. With one shared link it's an estimate, so per-person links are the recommendation. |
| **People who used it** | Different people who used at least one tool (a preview, a price or a checkout) | Counted **once per person per day, week and month**, whatever the number of uses. A person is ChatGPT's anonymous user ID (`openai/subject`) when the chat app sends it, otherwise the connector link. |
| **New and returning people** | First time ever, or back again | From the first day each person was seen |
| **Funnel, in people** | How far people get | Connected → used a tool → saw Picture 1 → saw a price → opened a payment link → paid. Each step is shown as a number of people and a percentage. |
| **Orders and money** | Sales | Paid orders, revenue, Prodigi cost, upscaling cost and margin, by day, week and month |
| **Costs** | What the service spends | Upscaling spend against the daily budget, and Prodigi spend |
| **Health** | Is it working? | Errors per tool, slow requests, and whether the service is up |

Use counts (how many times each tool ran) are recorded too, but the headline numbers are people.

### Where you see it
- **Stats page in `/admin`:**
  - today, the last 7 days, the last 30 days and all time
  - the funnel in people
  - a table of connector links showing who connected, first and last seen, people and orders
  - recent errors
- **Daily summary email** each morning:
  - yesterday and the last 7 days: new connections, people who used it, previews, payment links, paid orders, revenue and margin, upscaling spend, errors
  - anything waiting for you, such as orders to approve
  - this can switch to weekly once things are steady

### Emails to you, as they happen

| When | What the email says |
| --- | --- |
| **Every purchase** | Order number and time; the customer's name, email, phone and delivery address; what they bought (size, frame, fit, quantity) with a thumbnail and a link to the image; amount paid and tax; Prodigi cost, upscaling cost and margin; and a link to approve it in `/admin` while approve-first mode is on |
| Payment problem | A payment that can't be matched to an order, a wrong amount, or a failed payment notification |
| Prodigi rejected an order | Why it was rejected, and the automatic refund that went out |
| Order stuck | Waiting for your approval over 12 hours, approved but not sent to Prodigi within 2 hours, or not shipped within 7 days |
| Refund or dispute | Any refund, and any dispute (chargeback) opened by a card holder |
| Customer email bounced | The customer didn't get an update, so you can contact them another way |
| Upscaling budget | At 80% and at 100% of the daily budget |
| Errors | Repeated errors, such as 5 in 10 minutes, or one error in payment or ordering |
| Service down | From the uptime monitor, within a few minutes |
| Daily check mismatch | Payments, Prodigi orders and our records don't agree |
| Spending limit reached | An order over the per-order limit, or over the daily order limit, held for you |

To avoid floods of email, repeats of the same alert are grouped into one email per hour.

### Logs
- **Every request is logged:**
  - a request number and the time
  - the tool and the connector link
  - the chat app and a coded person ID
  - how long it took, and the result or error
- **Kept in our own database.** Vercel's own logs are only kept for a short time.
- **Privacy:**
  - logs never hold images, chat messages or personal details; those live only on the order
  - person IDs are stored coded (hashed), never in the form the chat app sends them
- **Retention:** usage records for 13 months, error details for 30 days.
- **Kept apart:** test and live data are separate, so testing never inflates the numbers.

### Decisions

| Decision | My recommendation |
| --- | --- |
| Address for order emails and alerts | Your own email; add a second person later if you like |
| Summary email | Daily at launch, weekly once steady |
| Who counts as one person | ChatGPT's anonymous user ID when it's sent, otherwise the connector link |
| Connector links | One per person, named, during the invite-only launch, so connections are exact |
| Uptime monitor | UptimeRobot or Better Stack, free plan |
| Error tracking | Our own error log and alerts first; add a tool such as Sentry later if needed |

---

## Phase 0: Set-up and decisions (you, about 1 hour)

**Goal:** everything needed before building starts.

**Your items**
- [ ] Create a **Stripe account**, or confirm you have one. Test mode is enough for now.
- [ ] Create a **fal.ai** account with about $10 of credit and an API key, for the upscaler. I'll ask for the key through a secure form, never in the chat.
- [ ] Choose a **support email** that customers will see, and the **address for order emails and alerts**.
- [ ] Create a free **Resend** account for emails. Order emails and alerts to your own address work straight away.
- [ ] Tell me whether you own a **domain** for the store. You'll need one for emails and the go-live.

**Decisions**
| Decision | Options | My recommendation |
| --- | --- | --- |
| Margin | % on top of Prodigi, a fixed $ per print, or round prices | Round prices per size (e.g. $89 / $109 / $139), shipping included |
| Who collects the address | A: the Stripe page · B: the chat | A |
| Currency | USD only · several | USD only for now |
| Where you ship | Everywhere Prodigi ships · a list | Start with the US, UK, EU and Israel |
| Payment provider | Stripe (needs a business in a supported country; Israel isn't one) · PayPal · an Israeli provider | PayPal, unless you set up a company in a Stripe country. The build starts in test mode either way. |

---

## Phase 1: Order records, privacy and monitoring (me, about 1.5 days)

**Status:** approved on Dec 19, 2026 ([review canvas](https://claude.ai/artifact/Quyg6d3VRdP6tabp5oCR5b)), with per-person connector links, the daily summary at 08:00 Israel time (06:00 UTC) and error alerts at 5 errors in 10 minutes. Code built and tested; going live waits for the database, the admin password and the Resend key (steps 11, 12 and 6).

**Goal:** a private place for orders, and no personal data in public files.

**What I build**
- A **database** (Neon Postgres, added through Vercel) with an orders table: customer, address, items, money, status history and references.
- `request_print` saves to the database; Blob keeps only images.
- **Remove the public `order.json` files**, including the existing ones, after moving them into the database.
- **An `/admin` page** behind a password: the order list with thumbnails, customer, address, items and status, plus search and CSV export.
- **Logging and usage tracking** (see “Logging and monitoring”):
  - every request is logged to the database
  - connections are counted by link and chat app
  - unique people are counted per day, week and month
- **The Stats page** in `/admin`.
- **Alert emails** for errors, and the **daily summary email**, sent through Resend.

**Your items**
- [ ] Approve adding the database in Vercel.
- [ ] Choose the admin password, or let me generate one.

**Decisions**
| Decision | My recommendation |
| --- | --- |
| How you log in to the admin page | One password now; a proper login (e.g. Google sign-in) before launch |
| How long to keep unpaid drafts | Delete after 30 days |

**Done when:**
- `/admin` shows the test requests with every detail, and no order file is public.
- The Stats page counts your own connection and use correctly: once, however many times you use it.
- The daily summary email arrives.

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
- The caps and budget fallback work in tests, every upscale's cost is logged, and the 80% and 100% budget emails arrive.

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
- **An email to you for every purchase**, with every detail (see the table in “Logging and monitoring”). The customer gets the payment provider's receipt.
- **Payment alerts:** unmatched payments, wrong amounts and failed payment notifications.
- **Funnel tracking:** payment links opened and paid, shown on the Stats page.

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

**Done when:** a test payment in ChatGPT produces a complete paid order in `/admin`, a new-order email to you, and the purchase in the Stats funnel.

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
- **Alerts:**
  - Prodigi rejections and the refunds that follow
  - stuck orders (waiting for approval, not sent, not shipped)
  - refunds and disputes
  - customer emails that bounce (Resend tells us)

**Your items**
- [ ] Verify your domain in Resend, so customer emails come from your address.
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
  - the alerts and the summary email from “Logging and monitoring”
- **Uptime monitoring:** a health check address that an outside monitor calls every few minutes, which emails you if the service is down.
- **Alert fire drill:** every alert is triggered once on staging, and you confirm each email arrives and makes sense.
- **Tests for the counting:** one person using the service many times counts once; test data never shows in the live numbers.

---

## Phase 5: Go live (both, about 1 day plus your paperwork)

**Your items**
- [ ] Legal pages: terms of sale, refund policy and privacy note. I draft them; a lawyer checks.
- [ ] Sales tax or VAT: check with an accountant, then turn on Stripe Tax.
- [ ] Activate Stripe and add the **live** keys through the secure form.
- [ ] Add a billing card at Prodigi and the **live** API key.
- [ ] Turn on two-factor sign-in at Vercel, the payment provider, Prodigi, fal.ai, Resend and the uptime monitor.

**Steps**
1. A real order to yourself, the smallest print, then judge the print that arrives.
2. Refund one real order, end to end.
3. 5–10 invited friends, with approve-first mode on.
4. Open it up after a week with no problems from the daily check, then switch off approve-first mode.

**What I do:**
- Switch to live keys and connect the domain.
- Issue new private connector links: one per invitee, named, so the Stats page shows exactly who connected.
- Point the alerts and the summary email at live data.
- Add a proper admin login.

**After launch:**
- Watch the daily summary and the Stats funnel.
- Switch the summary to weekly once things are steady.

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

**Total:** about 9–11 working days of building, including about a day for logging and monitoring, plus your accounts and paperwork.
