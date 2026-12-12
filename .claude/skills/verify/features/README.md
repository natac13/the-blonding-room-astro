# The Blonding Room verification map

This directory maps what a visitor does on theblondingroom.ca to how `scripts/verify.mjs` proves it. Read this index first, then use the matching feature file as the recipe.

## Baseline preconditions

- `pnpm install --frozen-lockfile` has run, and `verify.mjs --doctor` exits `0`.
- The target is either a fresh `dist/` served by the script or a deployed stage given with `--url`.
- The site has no data or state. Every run starts from the same build.

## Driving conventions

- Prefer roles and accessible names (`getByRole('link', { name: 'Book Now' })`), then the stable ids listed in each feature.
- Wait for a URL, an element, or a settled animation. Never use a fixed sleep.
- Map `https://theblondingroom.ca` URLs (canonical, sitemap, og:image) to the target before fetching them.

## Features

| Feature                       | File                                 | Script check                              |
| ----------------------------- | ------------------------------------ | ----------------------------------------- |
| Pages render and SEO tags     | [pages-and-seo.md](pages-and-seo.md) | `checkPage`, `checkSeo`, `checkSiteFiles` |
| Internal and external links   | [links.md](links.md)                 | `checkLinks`                              |
| Booking and contact           | [booking.md](booking.md)             | `checkBooking`                            |
| Menu, staff profiles, gallery | [interactions.md](interactions.md)   | `checkInteractions`                       |
