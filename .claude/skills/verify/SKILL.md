---
name: verify
description: Drive The Blonding Room's built static site (Astro, hosted on S3/CloudFront) in a real Chromium the way a visitor would and prove every page renders, links and booking contacts work, and SEO tags are complete. Use after any code, content, or dependency change, before opening or merging a PR, and to check a deployed stage.
---

# Verify The Blonding Room site

The site is static: `pnpm build` writes `dist/`, which deploys to S3 behind CloudFront. One script builds it, serves `dist/` the way the CloudFront router does, drives it in Chromium, and writes evidence. Exit code `0` means every check passed.

## Launch

```bash
pnpm install --frozen-lockfile
node .claude/skills/verify/scripts/verify.mjs              # pnpm build, then serve dist/ and drive it
node .claude/skills/verify/scripts/verify.mjs --no-build   # drive the dist/ already on disk
node .claude/skills/verify/scripts/verify.mjs --url https://dev.theblondingroom.ca   # drive a deployed stage
```

- The local server listens on a free port on `127.0.0.1`, so parallel runs never collide. It lives inside the script and stops when the script exits.
- The server copies the SST router in `infra/site.ts`: it tries the path, then `<path>.html`, then `<path>/index.html`, and otherwise serves `404.html` with HTTP 404. `astro preview` and `python -m http.server` don't match production for unknown URLs.
- Ready means the script printed `target: <url>`. A run takes about 15 seconds after the build.

## Doctor

```bash
node .claude/skills/verify/scripts/verify.mjs --doctor
```

Read-only. Reports the Node version, whether Playwright and `node_modules` are present, the age of `dist/`, and the target. Exit `2` names each problem. Run it first when anything looks off.

Playwright is not a project dependency. The script loads it from the repo, then the global npm root, then `/opt/node-tools` (cloud sessions). On a machine without it, run `npm i -g playwright && npx playwright install chromium`.

## Drive

The script runs these checks in order. [`features/README.md`](features/README.md) maps each one to what a visitor does.

1. **Pages.** Every URL in the sitemap, plus `/` and `/404.html`, at 1280x800. It scrolls each page to the end, then fails on any HTTP status other than 200, console error, uncaught exception, failed request, response with status 400 or higher, image that does not decode, `[data-animate]` section that never appears, or Montserrat or Parisienne web font that never loads. See [`features/pages-and-seo.md`](features/pages-and-seo.md).
2. **SEO.** Per page: `lang`, title, one `<h1>`, canonical and `og:url` equal to `https://theblondingroom.ca<path>`, `og:title`, `og:description`, `og:image` (fetched, must be an image), `twitter:card`, JSON-LD that parses. Site-wide: unique titles, `HairSalon` and `FAQPage` JSON-LD, `robots.txt`, sitemap, HTTP 404 for an unknown URL. A meta description outside 50 to 160 characters is a WARN, not a failure.
3. **Links.** Every internal `href` returns HTTP 200, and every `#fragment` exists on its target page. Every sitemap page has a link to it. External links must use `https` and are listed in the report but not fetched. See [`features/links.md`](features/links.md).
4. **Booking.** Every `tel:` and `sms:` link uses the phone number in `src/data/client-profile.json`, and every `mailto:` link uses its email address. The homepage has phone, email, and Maps links. Clicking `Book Now` on `/`, `Get In Touch` on `/services/`, and `Contact us` on the 404 page each lands on `/#contact-us` with the contact list in view. See [`features/booking.md`](features/booking.md).
5. **Interactions.** Mobile menu at 390x844, a staff card click through the ClientRouter, the salon carousel's `Next slide` button, and the salon gallery lightbox opening a photo and closing on Escape. See [`features/interactions.md`](features/interactions.md).

For a one-off check the script lacks, write a Playwright snippet against the same target and use the selectors from the feature files. A check that matters on every run belongs in `verify.mjs`.

`pnpm test` (vitest, `tests/seo.test.ts`) reads `dist/` HTML statically. It complements this skill, and does not replace it.

## Evidence

Each run writes `verify-output/<ISO timestamp>/`. The folder is in `.gitignore`. Pass `--out <dir>` to choose a different location.

- `report.json` holds `ok`, `findings` (failures), `warnings`, `passes`, the `external` links, and the SEO tags read from every page.
- `screenshots/` holds a full-page desktop screenshot of every page, `booking_contact-us.png`, `mobile_menu-open.png`, and `lightbox_open.png`.
- stdout lists one `PASS`, `WARN`, or `FAIL` line per result, then `OK` or `FAILED: n finding(s)` with the evidence path.

A proof cites the run folder and the relevant lines. To prove a change, run the script on the base commit and on the change, then compare the two reports. A failure that also happens on the base commit was not caused by the change. Report it anyway.

## Cleanup

The script closes its browser and server on exit, including on failure. Nothing else needs stopping. Never kill processes by name. `dist/` and `verify-output/` stay in place. Delete old run folders only when the user asks.

## Gotchas

- Astro's font provider fetches fonts at build time. If it cannot, the build still succeeds but ships no `@font-face`, and every page fails `fonts`. A build that cannot reach `api.fontsource.org`, such as a cloud session, shows `Could not fetch from https://api.fontsource.org` in the build log. Builds that load fonts from the installed `@fontsource/*` packages need no network.
- `--url` against `dev.theblondingroom.ca` works only from a network that can reach it. Cloud sessions block that host, so use local `dist/` there.
- The dev stage sends `x-robots-tag: noindex` on purpose (`infra/site.ts`). The script does not check headers, so production indexing is checked only by the meta-robots and `robots.txt` checks.
- Change the selectors in this skill whenever the matching markup changes: `[data-navbar-toggle]`, `#mobile-menu`, `#contact-us`, `#profile-cards`, `#gallery-salon`, `.pswp`.
