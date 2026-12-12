# Booking and contact

The salon has no online booking. A visitor books by phone, text, or email, so each booking prompt must lead to the contact list, and each contact link must reach the salon.

## Sub-features

- `book-cta-home`: `Book Now` on the hero goes to `/#contact-us`.
- `book-cta-services`: `Get In Touch` under "Ready to Book?" on `/services/` goes to `/#contact-us`.
- `book-cta-404`: `Contact us` on the 404 page goes to `/#contact-us`.
- `contact-links`: the homepage has a Google Maps link, `tel:5198546330`, and `mailto:theblondingroom@hotmail.com` (the `Location`, `Phone`, and `Email` items in `#contact-us`).
- `contact-consistency`: every `tel:`, `sms:`, and `mailto:` link on every page matches `src/data/client-profile.json`.

## How to get to it (user POV)

- Choose `Book Now` on the home page hero.
- Choose `Get In Touch` at the bottom of `/services/`.
- Choose `Contact Us` in the nav, or `Contact` in the footer.

## Driving it with verify.mjs

Preconditions:

- `src/data/client-profile.json` holds the real phone number and email address. This file is the source of truth.

- **Home CTA.** The script opens `/` and clicks `main` → `getByRole('link', { name: 'Book Now', exact: true })`, so a nav or footer link cannot stand in. The URL becomes `/#contact-us`, and `#contact-us` is inside the viewport.
- **Services CTA.** The script opens `/services/` and clicks `Get In Touch`. The result is the same as the home CTA.
- **404 CTA.** The script opens `/404.html` and clicks `Contact us`. The result is the same as the home CTA.
- **Contact links.** The script compares every `tel:`, `sms:`, and `mailto:` href with the profile, and checks that the homepage has `tel:`, `mailto:`, and `https://www.google.com/maps` links.
- **Proof.** `screenshots/booking_contact-us.png` shows the contact list after the last CTA click.

## Gotchas

- Open PRs add booking surfaces: #72 adds a mobile call and text strip, and #69 turns stylist pages into booking pages. The `tel:`/`sms:` consistency check covers new links automatically. Add each new CTA to the click list in `checkBooking`.
- If the phone number changes, update `client-profile.json`. The check reads the number from that file, so a hard-coded copy anywhere else fails.
