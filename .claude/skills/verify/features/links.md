# Links

Every link a visitor can click goes somewhere real: internal pages exist, in-page anchors exist, and outbound links use HTTPS.

## Sub-features

- `links-internal`: every internal `href` on every page returns HTTP 200.
- `links-anchor`: `/#about`, `/#contact-us`, `/#hair-services`, and `/#profile-cards` each point at an element with that id.
- `links-orphans`: every sitemap page has a link to it from another page.
- `links-external`: Instagram, Facebook, Google Maps, and staff Instagram links use `https`.

## How to get to it (user POV)

- The top nav: `Hair Services`, `About`, `Contact Us`.
- The footer nav: `Services`, `About`, `Team`, `Contact`, and Instagram.
- `View All Services` on the home page, the staff cards, and the 404 page links.

## Driving it with verify.mjs

Preconditions:

- The pages check has collected every `a[href]` on each page.

- **Internal.** The script resolves each `href` against the page, maps it to the target, and fetches it. A broken link produces `FAIL links <page> <href> -> HTTP 404`.
- **Anchor.** For an `href` with a `#fragment`, the script fetches the target HTML and looks for `id="<fragment>"`. A missing anchor produces `FAIL links <page> <href>: no element with id ...`.
- **External.** `report.json` field `external` lists every outbound URL, sorted. The script does not fetch them.
- **Proof.** One `PASS links *` line gives the count of external links.

## Gotchas

- External sites are not fetched because Instagram and Facebook block or rate-limit headless clients, and the cloud sandbox blocks them. To check them, open the listed URLs by hand.
