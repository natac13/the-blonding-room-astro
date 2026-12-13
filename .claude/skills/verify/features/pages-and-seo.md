# Pages and SEO

Every page loads cleanly, shows all of its content and images, and has complete search and share-preview tags.

## Sub-features

- `page-render`: every sitemap page returns HTTP 200 with no console errors, exceptions, or failed requests.
- `page-reveal`: every `[data-animate]` section appears once it is scrolled into view.
- `page-fonts`: the Montserrat and Parisienne web fonts load on every page.
- `page-images`: every image decodes. A lazy carousel slide that is not loaded yet is fetched and must return an image.
- `seo-tags`: title, one `<h1>`, canonical, `og:*`, `twitter:card`, and parseable JSON-LD on each page.
- `seo-site`: unique titles, `HairSalon` JSON-LD on `/`, `FAQPage` JSON-LD on `/services/`, `robots.txt`, and the sitemap.
- `not-found`: an unknown URL returns HTTP 404 with the "Page not found" page.

## How to get to it (user POV)

- Open `/`, `/services/`, and `/staff/<name>/` (tayler, lindsey, jing-jing, juana, sim).
- Search engines and share previews read the tags and `sitemap-index.xml`.
- Mistype a URL to see the 404 page.

## Driving it with verify.mjs

Preconditions:

- `dist/` is built from the commit under test.

- **Render.** The script opens each sitemap URL at 1280x800 and scrolls in 600px steps. Each page shows `PASS page <path>`.
- **Fonts.** After `document.fonts.ready`, the script lists the loaded font faces. Both families appear. A failure reads `FAIL fonts <path> Montserrat did not load`.
- **Images.** The script reads the state of every `<img>`. No `FAIL images` lines appear.
- **Tags.** The script reads the tags for each page into `report.json` under `pages[].seo`. Canonical equals `https://theblondingroom.ca<path>` with a trailing slash.
- **Share image.** The script fetches each `og:image` from the target. The response is HTTP 200 with an `image/*` content type.
- **404.** The script requests `/this-page-does-not-exist`. The response is HTTP 404 with the body text "Page not found".
- **Proof.** `screenshots/page_<path>.png` holds a full-page desktop screenshot of each page.

## Gotchas

- The home and services meta descriptions are longer than 160 characters, so they show as WARN lines. Shorten them for SEO, but they do not fail the run.
- `/404.html` is driven for errors and its contact link, but its SEO tags are skipped because it is not an indexed page.
- Carousel slides use `loading="lazy"` and stay off-screen horizontally, so they never load during a vertical scroll. That is expected.
