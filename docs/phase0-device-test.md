# Phase 0 — device test procedure

Goal: decide whether a local Android app can reliably load an Amazon listing and extract
enough **accurate** information to make discussing that product with an LLM substantially easier.

## 1. Install (once)

1. *(One-time, from a PC or Termux)* `bash scripts/create-signing-secrets.sh` — creates the
   test signing key in GitHub Actions secrets, then re-run the **Spike APK** workflow
   (Actions tab → Spike APK → Run workflow). Until this is done every build has a different
   signature and you must uninstall before installing the next one.
2. On the Pixel, open
   `https://github.com/mcroney531-ctrl/amshare/releases/tag/spike-latest` and tap
   `product-bridge-spike.apk`.
3. Allow your browser to "install unknown apps" when prompted, then install.
   Play Protect may warn about an unknown developer: choose *Install anyway*.
4. Updates: repeat step 2. With the persistent key it installs over the old build.

The release notes show the build number and commit; the app's status line shows the same.

## 2. The screen

- **Top:** URL box (paste a link + Go) — for testing without the share sheet.
- **Buttons (scroll sideways):** Extract · Copy · Share text · Share .md · Share .md (plain) ·
  Site: mobile/desktop · View: split/page/result · Export HTML · Copy diagnostics · Reset.
- **Grey line:** status — what is happening, and after extraction a ✓/✗ summary.
- **Middle:** the live Amazon page. You can scroll it, pick variants, close dialogs, solve a CAPTCHA.
- **Bottom:** the Markdown that would be shared, then diagnostics (event log, extracted data,
  price candidates and which selectors matched).

Extraction runs automatically 1.5 s after the page loads. Tap **Extract** after scrolling or
changing a variant to re-run it.

## 3. Test cases

Run every case in **mobile** mode first, then tap **Site:** to switch to **desktop** and repeat
(the page reloads and re-extracts). Use the 3D printers you are actually considering where possible.

| # | Case | How |
|---|------|-----|
| 1 | Standard product | Amazon app → product → Share → Product Bridge |
| 2 | Product with variants (colour/size) | Select a **non-default** variant in the Amazon app, then share |
| 3 | Bundle configurations ("printer only" vs "combo") | Select the combo, then share |
| 4 | Short link from the Amazon app | Any of the above (Amazon app shares `a.co/d/...` links) |
| 5 | URL from Chrome | Open the listing in Chrome → ⋮ → Share → Product Bridge |
| 6 | Coupon / promotional price | A listing showing "Apply $X coupon" or a deal badge |
| 7 | Missing / unavailable price | A "Currently unavailable" listing, or one showing only "See all buying options" |

For each case, compare the extracted result against **what the WebView page itself shows**:

- [ ] Page rendered (not blocked, no endless spinner). Note if a robot check appeared and whether solving it worked.
- [ ] Title correct.
- [ ] Price matches the price shown **in the WebView** (not a recommended product's price).
- [ ] Selected variant / bundle matches what you picked in the Amazon app.
- [ ] Rating + review count correct.
- [ ] About-this-item bullets present.
- [ ] Specifications present, no obvious duplicates, nothing from other products.
- [ ] Warnings are honest (nothing says "found" when it is wrong).
- [ ] Also note, but do **not** count as a failure: the WebView price differs from your
      signed-in Amazon app price. Record both.

A wrong value that looks right is a failure. A missing value with a warning is a partial success.

## 4. Sharing matrix

With one good extraction, try each method into each app and note what happens
(new chat? text in the composer? attachment? into your existing conversation? app missing from the share sheet?):

| Method | ChatGPT | Claude | Gemini |
|--------|---------|--------|--------|
| Copy → paste into an **existing** conversation | | | |
| Share text | | | |
| Share .md (text/markdown) | | | |
| Share .md (plain) | | | |

## 5. Sending results back

For each test case, tap **Copy diagnostics** and paste it into the Claude session (it contains the
log, the extracted data and the selectors used; query strings are stripped). Add one line with
what was right or wrong.

When something is missing or wrong, also tap **Export HTML**. The page is sanitised
**on the phone** before the share sheet opens: scripts, meta tags, comments, the site
header/footer (account greeting, delivery location, search box), form values,
tracking parameters, long token-like strings, e-mail addresses and location text are removed,
and all but a small set of structural attributes are stripped. The removal counts appear in the log.
Save the file to **Google Drive** (e.g. a "Product Bridge captures" folder) and tell Claude the
filename; Claude can read it from Drive. **Do not commit exports to this repository — it is public.**

Tap **Reset** to clear cookies, storage, cache and exported files at any time.

## 6. Exit criteria (from the plan)

Proceed to Phase 1 only if:

- Amazon links are received reliably from both the Amazon app and Chrome.
- Representative listings render (occasional robot checks you can solve are acceptable; a hard block is not).
- Title, price, variant and some specs are extracted correctly for most cases, in at least one of mobile/desktop mode.
- Extracted values match the rendered listing (signed-out vs signed-in price differences are a documented limitation, not a failure).
- Copy and at least one share method work into the AI apps you use.

If the WebView is reliably blocked, the next thing to evaluate is Firefox for Android with an
extension — not a hosted scraper, proxy or anti-bot workaround.
