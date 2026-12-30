# TROY: build log

A short documentary of how TROY was built, one entry per step.

### Step 0 - The prompt
Done: Turned the brief into a master prompt plus eight small step prompts, so any Claude chat or free LLM can rebuild or extend TROY one step at a time, logging each step.
Files: `PROMPT.md`
Next: Scaffold and data layer.

### Step 1 - Scaffold and database
Done: Chose plain Node 22 with zero dependencies, so nothing needs installing. The "database" is one JSON file with atomic writes (temp file, then rename), so a crash can't corrupt it.
Files: `package.json`, `lib/db.js`
Next: Talk to the Met.

### Step 2 - Met client and import job
Done: Client uses the new paginated `v1.1/search` (the old one returns 410), waits 120 ms between requests, and retries 403/429/5xx with backoff. The import keeps only public-domain items with a small image, saves every 25, and never wipes data if the API fails. Stores a derived `ratio` for layout and falls back to the bio's first word for missing nationality.
Files: `lib/met.js`, `scripts/import.js`
Run: `npm run import`
Next: Serve it.

### Step 3 - Server and API
Done: `node:http` server with `/api/paintings` (light list), `/api/paintings/:id` (full record, live-Met fallback, else 404) and `/api/status`. `/painting/:id` returns the app with Open Graph tags so shared links preview. Path-traversal guarded.
Files: `server.js`
Run: `npm start`
Next: The look.

### Step 4 - Frontend shell
Done: Calm design: dark default with light toggle, one soft-indigo accent, Inter as the only font, small type scale. Header with `TROY.` wordmark, nav, theme toggle and My Saves counter. History-API router, About page crediting the Met.
Files: `public/index.html`, `public/styles.css`, `public/app.js`
Next: Home and Explore.

### Step 5 - Home, Explore, detail modal
Done: Home has a slow quote slider with dots and one framed, uncropped painting, then Today's Selection (hash of the date) and Daily Ritual (visit streak). Explore is a masonry grid that reserves space from the museum's measurements and corrects to the real ratio on load; search, century and nationality filters, saved-only, lazy images. The detail opens as a modal and as its own URL, with all museum fields, both links, Save, Copy link and Met credit.
Files: `public/app.js`, `public/styles.css`
Next: Test it.

### Step 6 - Testing
Done: The cloud sandbox can't reach the Met, so I built a fake Met API (`test/mock-met.js`) and ran the real import against it: it dropped non-public-domain and image-less items as intended. A Chromium run checked home, slider, explore, search/filters, ratios, modal, save, copy link, Esc, deep link, Saves, Today, About, light theme and a 390px mobile layout. All passed. The live Met import itself is untested here.
Files: `test/mock-met.js`
Next: You run `npm run import` on your machine; later add artist pages and a timeline.

### Step 7 - Logo
Done: Made the supplied logo (light art on black) transparent, so it sits on the page background. Added it beside the TROY. wordmark and as the browser-tab icon. On the light theme a CSS filter turns it dark.
Files: `public/logo.png`, `public/favicon.png`, `public/index.html`, `public/styles.css`
Next: Run the site, check the import, then SQLite / artist pages / timeline.

### Step 8 - Greek skin
Done: Light theme is ivory + antique gold, dark theme is warm black + soft gold. Greek key (meander) borders on the top, footer, dividers and detail pop-up; stitched gold line under the header; double-line gilded frames on paintings. Background: faint marble veining, two fluted columns that drift with the mouse and scroll, and a soft gold light that follows the cursor. Sections fade in as you scroll. Headings use Cormorant Garamond (serif); everything else stays Inter. Motion is skipped for "reduce motion"; the glow only runs with a mouse.
Files: `public/greek.css` (all colours and ornaments), `public/greek.js` (cursor glow, parallax), `public/index.html`, `public/app.js` (dividers, fade-in)
Undo: delete the `greek.css` and `greek.js` lines in `index.html` to get the plain look back.
Next: Run the site, check the import, then SQLite / artist pages / timeline.

### Step 9 - Frieze borders and painted-ceiling background
Done: Replaced the marble with a painted-ceiling look: golden sky, slowly drifting clouds, nested Gothic pointed ribs with small bosses, and stars that glow near the cursor. Borders now carry a frieze of tiny black-figure scenes: marching Spartan-style hoplites, chariots at a gallop, duels with a fallen warrior, a king on his throne giving orders, and the Trojan horse hauled on wheels. The frieze runs along the top and footer, between sections, and over the detail pop-up. The meander lines were made finer and rounder, and motion eased out.
Files: `public/frieze.svg` (the figures), `public/greek.css`, `public/greek.js`, `public/index.html`
Option: to use your own fresco image as the sky, save it as `public/ceiling.jpg` and enable the commented block at the bottom of `greek.css`.
Next: Run the site, check the import, then SQLite / artist pages / timeline.

### Step 10 - Calm skin
Done: Removed the ornate Greek borders, columns, stars and clouds. The site is now minimal and easy on the eyes: warm linen (light) and soft umber (dark), one muted ochre accent, serif headings, paintings hung with a thin mat and a soft shadow, a faint canvas grain and a gentle warm wash at the top. Motion is only a slow fade-in. The Greek version is archived in `extras/greek-skin/`.
Files: `public/calm.css`, `public/index.html`, `public/app.js`, `extras/greek-skin/*`
Next: Run the site, then SQLite / artist pages / timeline.

### Step 11 - Studio skin (editorial art look)
Done: Matched the style of the reference images: a hairline column grid, tiny monospaced labels, numbered nav, live local time, and "N° 001" numbering on every painting. The hero painting is annotated with thin leader lines carrying the museum's own title, artist, date, medium and size. A slow dotted wave sheet (generative art on a canvas) sits behind the hero and lifts gently near the cursor; it pauses off-screen and shows a still frame for "reduce motion". Hover on a painting shows small crop-mark corners. Detail pop-up is a clean table of hairline rows. One quiet sage accent on paper (light) and deep ink (dark). The previous calm and Greek looks are archived in `extras/`.
Files: `public/studio.css`, `public/wave.js`, `public/index.html`, `public/app.js`, `extras/calm-skin/*`
Next: Run the site, then SQLite / artist pages / timeline.

## Step 12: Background art
Replaced the editorial skin with a quiet interface over generative backgrounds: ink-wash mountains, topographic contours, a dotted point-cloud, flow lines, and a blurred "painting glow" of today's pick. The header's Art button cycles them and remembers the choice. Motion is slow, pauses when the tab is hidden, and stops with "reduce motion". Files: public/art.js, public/art.css.

## Step 13: Artists and Timeline
Added /artists (everyone in the gallery, with a few thumbnails), /artist/:slug (their paintings oldest first, with the museum's bio line), and /timeline (one sideways-scrolling row per century). The artist name in the painting window now links to the artist page. Built only from the museum's own fields. Files: public/app.js, art.css, index.html (nav), server.js (routes).

## Step 14: The big feature pass
Painting window: next/previous (arrows, swipe, buttons), "More like this", zoom (wheel, pinch, drag, double-click; loads the museum's full-size file), Download, Print (prints only the painting and caption). Explore: sort, colour filter (colours are read from the images in your browser, once, then remembered), search over title/artist/medium/nationality/date with suggestions, Slideshow. Saves: named collections, share links, export/import file. Hosting: sitemap.xml, robots.txt, Dockerfile, DEPLOY.md. Accounts left out on purpose.

## Step 15: Paintings from around the world
Import now covers 6 Met departments plus the Art Institute of Chicago and the Cleveland Museum of Art (all public domain / CC0). Each museum imports independently, so one being down does not stop the rest. Added lib/world.js to unify nationality labels and derive a region, plus Region and Museum filters, per-museum credits in the painting window, and updated About/footer credit. Files: lib/aic.js, lib/cma.js, lib/http.js, lib/world.js, scripts/import.js, public/app.js.

## Step 16: Ten backgrounds, new one each visit
Added five designs (ridgelines, constellation, halftone, watercolour, moiré rings) to the five existing ones. The site now draws one at random on each visit or refresh, never repeating the last. The Art button can lock a favourite instead. File: public/art.js.

## Step 17: Faster import
Museums now import at the same time, the Met uses 5 requests in flight (still at least 100 ms between starts), retries are shorter, progress prints often, and Ctrl+C saves what it has. File: scripts/import.js, lib/http.js.

## Step 18: Search in the top bar, fresh paintings each visit
On Explore, when the filters scroll out of sight a search box appears in the top bar (the two boxes mirror each other). Explore's default order and the home picture are now new on every visit (Today's Selection stays the same all day). The colour filter was blocked by the museums' image servers, so images now come through /img on TROY's own server (only addresses already in the gallery, nothing stored). Files: public/app.js, art.css, index.html, server.js.

## Step 19: The famous painters
Why they were missing: the import took the first paintings each museum listed, not the famous ones, and the three museums own few Leonardo/Michelangelo paintings. Now (1) the import searches every museum by ~66 famous painters' names, (2) a new Wikimedia source adds famous paintings held elsewhere (Louvre, Prado...) from Wikidata with Commons images, (3) a Masters only filter, masters first on the Artists page, and the home picture prefers a master's work. Files: lib/famous.js, lib/wiki.js, scripts/import.js, public/app.js, server.js.

## Step 20: Customer care, privacy, safety
Added Privacy & safety, Terms and Contact pages (footer links), a Report a problem link in every painting window (needs TROY_EMAIL), a friendly not-found page, security headers with a Content-Security-Policy (no outside scripts, so no ads), a request-rate limit, and data/hidden.json to take a painting down instantly. Files: server.js, public/app.js, public/index.html, README.md.

## Step 21: Share buttons + site feedback
- Share: header icon, footer "Share TROY", and a Share button on every painting. Phones open the native share menu; desktop gets a sheet (copy link, WhatsApp, Telegram, X, Facebook, Reddit, Pinterest, Email).
- Link previews: every page now has Open Graph/Twitter tags (paintings use their own image) so shared links look good.
- Feedback: /feedback page (stars, type, message, optional email, hidden spam trap). POST /api/feedback is rate-limited (5/min), saved to data/feedback.jsonl and forwarded to TROY_WEB3FORMS_KEY (email) and/or TROY_FEEDBACK_WEBHOOK (Discord/Slack). Privacy page updated.

## Step 22: https everywhere in sitemap / canonical / Open Graph
- One `baseUrl()` in server.js now feeds the sitemap, robots.txt, `og:url` and a new `<link rel="canonical">`. It uses TROY_URL, then Render's RENDER_EXTERNAL_URL, then the Host header, and always forces https except on localhost (the request protocol is never used, because Render's proxy reports http).

## Step 23: Google Search Console verification file
- Added `public/google1e0df8abfc805c5d.html` (content: `google-site-verification: google1e0df8abfc805c5d.html`, no trailing newline). Served by the normal static route. DO NOT REMOVE: Google rechecks it.

## Step 24: GoatCounter analytics (cookie-free)
- index.html: GoatCounter script (https://troy.goatcounter.com/count, loaded from https://gc.zgo.at/count.js) before `</body>`. It counts the first load itself.
- app.js `countView()` calls `window.goatcounter.count({path})` on every later route change (pages, artists, each painting, next/previous), skipping repeats of the same path.
- CSP: `script-src` + https://gc.zgo.at; `connect-src` and `img-src` + https://troy.goatcounter.com. (img-src already allowed https: for museum images, so it cannot be narrowed further.)
- Privacy and About text updated: no accounts, no ads, no cookies, only anonymous page-view counts.

## Step 25: Pinterest domain verification
- Added `<meta name="p:domain_verify" content="d55fec45ee7e27e1a71dc59c212404f1"/>` in the `<head>` of public/index.html (raw HTML, not JavaScript). DO NOT REMOVE: Pinterest rechecks it. The server only replaces the `<title>` line, so the tag stays on every page.

## 2026-12-27 — Stage 1 credits, museums and image rights

- Corrected source descriptions and per-image credits. Resolved 28 Wikidata labels, merged 38 alternate spellings and omitted 556 unknown collection labels.
- Checked 542 Commons images and recorded 517 rights statements. Listed all 1,201 unconfirmed records in `reports/stage-1-unconfirmed.csv`. All 4,231 paintings, IDs and existing source links are preserved.

## 2026-12-27 — Stage 1 museum rights and Commons review

- Set 1,176 rights fields to CC0. The Met API confirmed `isPublicDomain` for 739 object IDs. Cleveland confirmed `share_license_status` of CC0 for 437 matching IDs and accession numbers. No museum rights remain unresolved.
- Met object 435846 is public domain. Its stored thumbnail and full image (`0540.jpg`) returned 404. The API now lists `DP-48131-001.jpg`. Both stored URLs remain unchanged.
- Hid the 25 unresolved Commons records via `data/hidden.json`, including in Legend links and the image proxy. The review CSV lists them. All 4,231 records remain on disk, with 4,206 visible and all six Legends available.

## 2026-12-27 — Stage 1 image repair

- Replaced the broken image and thumbnail for Met painting 435846 with the URLs from the Met API. Verified both images load. The painting ID, `/painting/435846` and museum record link are unchanged.

## 2026-12-27 — Stage 2a pagination and gzip

- Added Show more for painting grids (24), individual Timeline groups (12) and the Artists list (30). Search and navigation use full results. History keeps the expanded batches and scroll positions.
- Included BCE and undated paintings in Timeline. Colour analysis continues past failed images and supports the Met’s same-path image redirect.
- Added negotiated gzip with Node zlib. Local HTTP tests measured 1,638,229 bytes for `/api/paintings` and 238,781 bytes with gzip. Node simulations checked list controls and history. Browser layout remains unverified.

## 2026-12-27 — Stage 2a Timeline

- Show more scrolls only the selected century to the first newly added painting. The row moves instantly when reduced motion is enabled.

## 2026-12-28 — Stage 3b, Keep the spirit

- Restored the gallery wall and Winged Victory on Home, with the daily quote, framed paintings, three Legend medallions and the existing local streak. Added the preview’s SVG wordmark and shared black footer.
- Replaced the old intro and generative backgrounds with a skippable daily dust intro. Added thumbnail and full-image recovery for the featured paintings.
- Checked 19 routes and the theme CSP hash with Node. Tested both themes at 320, 390, 768 and 1440 px in Edge, including reduced motion, painting details, Show more and Saves. Browser tests used API snapshots and local images because external image servers were unreachable.

## 2026-12-28 — Stage 3b Home navigation

- Restored the desktop divider, left-aligned links and right-side Share, Saves and menu controls in `public/spirit.css`. Kept the crest, SVG lettering and compact mobile layout.
- Tested the header in Edge at 11 widths from 320 to 1512 px, including both sides of the mobile breakpoint. Verified the Share dialog, My Saves and menu with local test data.

## 2026-12-28 — Stage 3b shared navigation

- Applied Home's header across the gallery. Restored transparent scroll and reveal behavior, kept the active underline and protected search and menu focus. The search field sits below the links on narrower screens without shifting the page.
- Compared navigation with Render. Tested 13 widths from 320 to 1512 px in Edge using local API and image fixtures, including mouse, touch, keyboard, both themes and search sync. Verified the main routes and stylesheets on a separate local Node instance.

## 2026-12-28 — Home gallery lighting

- Restored Render’s wall sizing and bottom fade in `public/spirit.css`. Raised the spotlight brightness by 10% behind the existing Winged Victory layer.
- Checked both themes at 320, 390, 768, 1440 and 1512 px in Edge with local fixtures. The statue, painting and header kept their geometry. The three dark wall spotlight centers measured about 10% brighter.

## 2026-12-28 — Winged Victory on scroll

- The Home wall now fades out as Winged Victory moves to the center. A shallow WebGL relief turns the original 1086 × 1448 image through 16 degrees. Scrolling up reverses the motion. Browsers without WebGL use CSS perspective, and reduced motion keeps the statue still.
- Checked the transition in Edge at 320, 390, 768, 1440 and 1512 px with local fixtures. Verified the return to the opening pose, navigation away and back, reduced motion and the CSS fallback.

## 2026-12-28 — 3D Winged Victory and dust intro

- Home now uses Cosmo Wenman’s Winged Victory scan with a 34-degree turn, ambient occlusion and real-time lighting. About and `public/home-entrance/winged-victory.txt` credit the source and CC BY 3.0 licence.
- A fresh localhost Home load replays the dust intro. Public visits keep the daily limit.

## 2026-12-28 — Sculpture detail and quieter intro

- Removed the visible skip caption and kept tap, click and keyboard dismissal. Mapped the existing full-resolution photograph onto the rotating sculpture for sharper feather edges, fabric folds and stone grain. All 50,000 triangles are unchanged.
- Checked the intro, turning sculpture, spotlight fade, return from Explore, reduced motion and photo fallback in Edge with local fixtures. Verified the updated files through the Node server on a temporary port.

## 2026-12-28 — Home Legends and shared footer

- Restored the original Home Legends cards, story labels, Explore Legends button and scroll reveal. Phones use compact horizontal cards.
- Aligned the footer credits and links with the gallery, reused the share icon and enlarged the existing SVG wordmark across the black footer.
- Checked localhost at 320, 390, 768 and 1440 px. Opened all three stories, the Legends list, About and the share sheet. No horizontal overflow or console errors appeared.

## 2026-12-29 — Home polish and sentence case

- Balanced the quote and resized the heading. The sculpture clears the heading on tablets and desktops and switches to the still photograph on phones after sustained slow frames.
- Used sentence case for interface labels, aligned the Home sections, softened the collection link and fitted the menu to short screens. The catalogue is unchanged.
- Checked Home in Edge at 320, 360, 390 and 430 px in both orientations, plus tablet and desktop sizes. Tested the menu, link focus, 44 px targets, scroll reversal and simulated slow frames. The screenshot tests used cached copies of the two catalogue images.

## 2026-12-29 — Gallery floor, sculpture zoom and rotating backgrounds

- Anchored Winged Victory to a textured floor with a contact shadow. The camera now projects the existing scan directly into a screen-sized WebGL canvas, with sharper texture filtering through the turn.
- Changed the heading to “Your Home, Your Museum.” Home advances through the five original quotes on reload. Other pages cycle through three watercolour washes and three painting glows. Both choices stay fixed during navigation, with no extra controls.
- Tested seven loads in the same tab, including opening a painting and returning Home. Checked Edge layouts from 320 to 1920 px, both themes, reduced motion and the still-photo fallback using cached artwork for the visual checks.

## 2026-12-29 — Home statue grounding and detail

- Removed the floor, seam and shadow. The lowest point of the rotating plinth stays at the bottom of the continuous wall with a short fade.
- Resized the WebGL buffer with the statue at up to 2× device density. Kept mipmaps and enabled up to 8× anisotropic filtering. Capped zoom at the existing 1086 × 1448 photo's resolution and made a 900 × 1200 copy for phones. No new external photo was used.
- Checked bottom-row coverage during forward and reverse scrolls in Edge at 320, 390, 768 and 1440 px. Also checked reduced motion, the still photo, slow frames and landscape orientation.

## 2026-12-29 — Larger Home statue and sharper marble

- Framed the grounded statue at up to 88% of desktop height and 115% on scroll. Adjusted the camera through the turn, kept the stone visible behind the sections and set the Legends card backgrounds to 65% opacity. The Home header hides or has a solid background when scrolled.
- Remapped the existing scan to Marie-Lan Nguyen’s public-domain photograph. Phones use a local 1320 × 2000 copy. Desktops can load the 2300 × 3485 original through a fixed, cached server request. The test network could not reach Commons, so visual checks used the local texture.
- Checked forward and reverse scrolling at 1440 and 390 px in Edge at 1× and 2× density. The base stayed at the bottom and the desktop opening left 28 px of clearance. Checked narrow screens, reduced motion, the still fallback and server cache and error handling.

## 2026-12-29 — Stage 3c pictures and marble

- Resolved 3,016 Commons records in small imageinfo batches for 500 px cards and 960 px views. Kept direct originals only below the requested width. The one small TIFF uses its PNG preview for display. Measured colours once for all 4,231 paintings. The filter now uses the catalogue without fetching images for analysis.
- Restricted the entrance and daily selections to the Met and Cleveland. Failed selections switch with their credits and links. Failed lazy cards keep a placeholder. Updated the image referrer policy, privacy text and Wikimedia request identity.
- Kept the opening pose and gave the scan a brighter ivory finish. The lower view centres the wings at 135% height on desktop and 140% on phones. Checked Edge at 1440 and 390 px with cached museum images and simulated failures. The temporary read-only GitHub job fetched real images. Local DNS blocked direct museum access.

## 2026-12-29 — Stage 3c Wikimedia zoom and downloads

- Queried Commons imageinfo in batches of ten with a 1.2 second pause, fetching only metadata. Saved 1,817 addresses for 1920 px images and 1,199 for smaller originals. All card and painting page addresses stayed unchanged.
- Zoom keeps the current image until the replacement loads. Download retries the page image on failure. Checked both paths in Edge at 1440 and 390 px using local fixtures, including early clicks, failures and smaller originals. No live image downloads were performed for this change.

## 2026-12-29 — Stage 3c Winged Victory colour

- Matched the Home sculpture to the warm stone reference with muted beige highlights and brown shadows. Adjusted both the WebGL material and the still photo, keeping the existing framing and scroll motion.
- Checked the opening, turn and lower view in Edge at 1440 and 390 px with the local texture. Verified the still fallback and found no rendering errors or sideways overflow.

## 2026-12-29 — Stage 3c Winged Victory detail

- Mapped the existing still photo’s feather grooves to both wings and its stone texture to the plinth. Brought out the folds in the Louvre photograph while preserving the warm palette, framing and motion. No extra image requests.
- Checked Home in Edge at 390, 1440 and 1890 px with the local texture, including reverse scrolling, 2× density, reduced motion, a missing detail image and the slow phone fallback. No WebGL errors or horizontal overflow.

## 2026-12-30 — Stage 4, a lighter Home and simpler browsing

- Versioned local media and fonts, added conditional GET and HEAD with ETags, compressed the statue model and reused the catalogue response until the catalogue or hidden list changes.
- Home preloads the model and stone photograph. The daily dust intro or still mark waits for data, both featured paintings, fonts and the first statue frame or fallback, with a ten-second limit. The optional desktop original waits until the page is ready. The model, shaders, wall and textures are unchanged.
- Kept Timeline’s Show more beside its own scroll strip. Removed saves, collections and visit streaks. Old /saves and /c links lead to Explore. Today still has its painting and reading.
- Removed two old wall files, the silhouette and two duplicate portraits. Kept the five scene JPEGs after confirming all five load on their respective Legends pages.
- Checked Edge at 1440 and 390 px with cached artwork, slow and failed loads, reduced motion, WebGL fallback and Timeline layouts from 320 to 1440 px. Repeat Home requests transferred about 6 KB from TROY including headers, down from about 2.4 MB. The full Commons texture and live museum delivery could not be compared locally.

## 2026-12-30 - Home preloader flash

- The first inline script covers Home before the deferred preloader runs. The cover clears when the preloader takes over or after ten seconds if the script is blocked.
- Tested in Edge at 1440 and 390 px with a throttled connection and a 2.3-second script delay. No header or footer flashed, Explore stayed uncovered and reduced motion kept the mark still. With the script blocked, Home appeared after ten seconds and the Explore link worked.

## 2026-12-30 - Dust timing on Home

- The dust plays on every fresh Home load. The first visit each local day runs for five seconds and later loads, including refreshes, run for three. Reduced motion keeps a still mark for the same interval.
- The mark waits for the page load, both paintings, the wall, fonts, the statue or its fallback and all three Legends covers. The ten-second safety limit still takes precedence.
- Checked first visits and refreshes in Edge at 1440 and 390 px. Tested delayed assets, early taps, reduced motion, Explore, a blocked preloader script and the ten-second limit with a stalled request.

## 2026-12-30 - Home in light and dark

- Reused the textured wall in both themes and lit it in warm ivory for light mode. Removed the separate light wall, old mobile navigation layouts and unused theme icon rules.
- Fitted the whole opening wing beside the artwork on desktop and beside its label on phones. Adjusted the stone lighting and shadow, then softened the statue behind Today's reading. Kept the scan, photographs and reduced-motion fallback.
- Checked Edge layouts from 320 to 1920 px, including long captions and landscape phones. Tested both themes at 1440 and 390 px, scrolling, reduced motion, a blocked model, slow loads and the dust intro. Confirmed all 220 portraits and five dynamic Legends scenes are used. Museum requests used cached examples. No physical phone test.

## 2026-12-30 - Centre the Home introduction

- Centred the tagline, quote, painting, caption and Explore link. Kept the wing clear of the centred content, including on short phones.
- Measured alignment in Edge from 320 to 1920 px with cached artwork. Checked both themes at 390 and 1440 px and the reduced-motion layout.
