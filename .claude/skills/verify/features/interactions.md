# Menu, staff profiles, and gallery

The interactive parts of the site work: the mobile menu, navigating from a staff card to that person's profile, the photo carousel, and the photo lightbox.

## Sub-features

- `menu-mobile`: at 390x844 the menu button opens the menu, sets `aria-expanded="true"`, and choosing `Contact Us` closes it and lands on `#contact-us`.
- `staff-profile`: clicking a card in `#profile-cards` navigates with the ClientRouter to `/staff/<id>` and shows that person's name as the `<h1>`.
- `gallery-carousel`: `Next slide` in `#gallery-salon` moves the carousel to the next slide.
- `gallery-lightbox`: clicking a photo in the `#gallery-salon` carousel opens PhotoSwipe with a decoded full-size image, and Escape closes it.

## How to get to it (user POV)

- On a phone, tap the three-line button at the top right.
- On the home page, scroll to "Our Team" and choose a stylist.
- On the home page, use the arrows beside the salon carousel, or choose a photo in it.

## Driving it with verify.mjs

Preconditions:

- JavaScript runs. Every widget here is a client script bound on `astro:page-load`.

- **Menu.** The script clicks `[data-navbar-toggle]` and waits for the height of `#mobile-menu` to stop changing. `aria-expanded` is `"true"`. It then clicks the link. The URL ends `#contact-us`, and `aria-expanded` is `"false"`.
- **Staff.** The script clicks the first `#profile-cards a[href^="/staff/"]`. The URL path matches the card `href`, and the page has an `<h1>`.
- **Carousel.** The script clicks `getByRole('button', { name: 'Next slide' })` in `#gallery-salon`. The `.embla__dot--active` index changes.
- **Lightbox.** The script clicks the first `#gallery-salon a[data-pswp-width]` and waits for a decoded image in `.pswp--open .pswp__img`. It waits for the `.pswp__bg` opacity to stop changing, then presses Escape. `.pswp--open` is removed.
- **Proof.** `screenshots/mobile_menu-open.png` shows the open menu, and `screenshots/lightbox_open.png` shows the open lightbox.

## Gotchas

- The menu opens with a 500ms height transition. A link counts as visible partway through it, so wait for the height to settle before taking a screenshot.
- PhotoSwipe ignores Escape and its Close button until the open animation finishes, about half a second. Wait for the backdrop opacity to settle. Do not press Escape as soon as the image appears.
- The ClientRouter swaps the whole `<nav>` on navigation. Look up the toggle again after any navigation. Do not reuse a handle from before it.
