#!/usr/bin/env node
/* eslint-disable no-console -- this script reports to the terminal */
// Drives The Blonding Room site in a real browser the way a visitor would and
// writes evidence to verify-output/<run>/. Exit code 0 means every check passed.
//
//   node .claude/skills/verify/scripts/verify.mjs                 build dist/, serve it like CloudFront, drive it
//   node .claude/skills/verify/scripts/verify.mjs --no-build      drive the existing dist/
//   node .claude/skills/verify/scripts/verify.mjs --url https://dev.theblondingroom.ca
//   node .claude/skills/verify/scripts/verify.mjs --doctor        preflight only, drives nothing

import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const ROOT = resolve(import.meta.dirname, '../../../..')
const DIST = join(ROOT, 'dist')
const SITE_ORIGIN = 'https://theblondingroom.ca'
const PROFILE = JSON.parse(
  readFileSync(join(ROOT, 'src/data/client-profile.json'), 'utf8'),
)
const PHONE_DIGITS = PROFILE.phoneNumber.replace(/\D/g, '')

const { values: args } = parseArgs({
  options: {
    url: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    doctor: { type: 'boolean', default: false },
    out: { type: 'string' },
  },
})

// ---------------------------------------------------------------- doctor

function loadPlaywright() {
  const roots = [
    ROOT,
    spawnSync('npm', ['root', '-g'], { encoding: 'utf8' }).stdout?.trim(),
    '/opt/node-tools',
  ]
  for (const root of roots.filter(Boolean)) {
    try {
      return createRequire(join(root, 'noop.js'))('playwright')
    } catch {}
  }
  return null
}

function doctor() {
  const problems = []
  const [major] = process.versions.node.split('.').map(Number)
  if (major < 22)
    problems.push(
      `Node ${process.versions.node} is too old; .nvmrc asks for ${readFileSync(join(ROOT, '.nvmrc'), 'utf8').trim()}`,
    )
  if (!existsSync(join(ROOT, 'node_modules/astro')))
    problems.push('node_modules missing: run `pnpm install`')
  const pw = loadPlaywright()
  if (!pw)
    problems.push(
      'playwright not found: `npm i -g playwright && npx playwright install chromium`',
    )
  if (args['no-build'] && !args.url && !existsSync(join(DIST, 'index.html')))
    problems.push('--no-build given but dist/index.html is missing')
  if (existsSync(join(DIST, 'index.html'))) {
    const age = Math.round(
      (Date.now() - statSync(join(DIST, 'index.html')).mtimeMs) / 60000,
    )
    console.log(`doctor: dist/ built ${age} min ago`)
  }
  console.log(
    `doctor: node ${process.versions.node}, playwright ${pw ? 'found' : 'MISSING'}, target ${args.url ?? 'local dist/'}`,
  )
  return { problems, pw }
}

// ---------------------------------------------------------------- local server (models the SST/CloudFront router)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
}

// SST's viewer-request function tries the path, then `.html`, then `/index.html`;
// anything else gets errorPage (404.html) with a real 404 status (infra/site.ts).
function resolveDistFile(pathname) {
  let clean
  try {
    clean = decodeURIComponent(pathname).replace(/\/+$/, '/')
  } catch {
    return null
  }
  const candidates = clean.endsWith('/')
    ? [`${clean}index.html`]
    : [clean, `${clean}.html`, `${clean}/index.html`]
  for (const candidate of candidates) {
    const file = join(DIST, candidate)
    const inside = !relative(DIST, file).startsWith('..')
    if (inside && existsSync(file) && statSync(file).isFile()) return file
  }
  return null
}

function serveDist() {
  const server = createServer((req, res) => {
    const file = resolveDistFile(new URL(req.url, 'http://x').pathname)
    const body = readFileSync(file ?? join(DIST, '404.html'))
    res.writeHead(file ? 200 : 404, {
      'content-type':
        (file ? MIME[extname(file)] : MIME['.html']) ??
        'application/octet-stream',
    })
    res.end(body)
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

// ---------------------------------------------------------------- checks

const findings = []
const warnings = []
const passes = []
const fail = (check, where, message) => {
  if (
    !findings.some(
      (f) => f.check === check && f.where === where && f.message === message,
    )
  )
    findings.push({ check, where, message })
}
// Advice that should not fail a run, e.g. a description Google will truncate.
const warn = (check, where, message) => warnings.push({ check, where, message })
const pass = (check, where, message) => passes.push({ check, where, message })

function toTarget(base, href) {
  const url = new URL(href, base)
  return url.origin === SITE_ORIGIN
    ? new URL(url.pathname + url.search + url.hash, base)
    : url
}

async function sitemapPaths(request, base) {
  const index = await request.get(new URL('/sitemap-index.xml', base).href)
  if (!index.ok())
    return (fail('sitemap', '/sitemap-index.xml', `HTTP ${index.status()}`), [])
  const paths = []
  for (const [, loc] of (await index.text()).matchAll(/<loc>(.*?)<\/loc>/g)) {
    const sub = await request.get(toTarget(base, loc).href)
    if (!sub.ok()) fail('sitemap', loc, `HTTP ${sub.status()}`)
    for (const [, page] of (await sub.text()).matchAll(/<loc>(.*?)<\/loc>/g)) {
      if (!page.startsWith(`${SITE_ORIGIN}/`))
        fail('sitemap', page, `sitemap URL is not on ${SITE_ORIGIN}`)
      paths.push(new URL(page).pathname)
    }
  }
  if (!paths.includes('/') || !paths.includes('/services/'))
    fail(
      'sitemap',
      '/sitemap-index.xml',
      `sitemap lists ${paths.length} pages and lacks / or /services/`,
    )
  return paths
}

async function readSeo(page) {
  return page.evaluate(() => {
    const meta = (key) =>
      document
        .querySelector(`meta[name="${key}"], meta[property="${key}"]`)
        ?.getAttribute('content') ?? null
    const jsonLd = [
      ...document.querySelectorAll('script[type="application/ld+json"]'),
    ].map((s) => {
      try {
        return JSON.parse(s.textContent)
      } catch (error) {
        return { parseError: String(error) }
      }
    })
    return {
      lang: document.documentElement.lang,
      title: document.title,
      h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
      canonical:
        document.querySelector('link[rel="canonical"]')?.getAttribute('href') ??
        null,
      robots: meta('robots'),
      description: meta('description'),
      og: Object.fromEntries(
        [
          'og:title',
          'og:description',
          'og:url',
          'og:image',
          'og:image:alt',
          'og:type',
          'twitter:card',
        ].map((k) => [k, meta(k)]),
      ),
      jsonLd,
    }
  })
}

// Every page: renders, no errors, images decode, SEO tags complete and self-consistent.
async function checkPage(ctx, path, { seoChecks = true } = {}) {
  const { browser, base, request, shots } = ctx
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on(
    'console',
    (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`),
  )
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('requestfailed', (r) =>
    errors.push(`request failed: ${r.url()} (${r.failure()?.errorText})`),
  )
  page.on(
    'response',
    (r) => r.status() >= 400 && errors.push(`HTTP ${r.status()}: ${r.url()}`),
  )

  const response = await page.goto(new URL(path, base).href, {
    waitUntil: 'load',
  })
  if (response.status() !== 200) fail('page', path, `HTTP ${response.status()}`)
  // Walk the page so lazy images load and [data-animate] sections reveal.
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y)
      await new Promise((r) => setTimeout(r, 60))
    }
  })
  await page.waitForLoadState('networkidle')
  // Astro's font provider drops @font-face silently when it cannot fetch fonts at build time.
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts]
      .filter((f) => f.status === 'loaded')
      .map((f) => f.family)
  })
  for (const family of ['Montserrat', 'Parisienne'])
    if (!fonts.some((f) => f.startsWith(family)))
      fail(
        'fonts',
        path,
        `${family} did not load (loaded: ${fonts.join(', ') || 'none'})`,
      )
  // Lazy slides in a carousel stay unloaded until swiped to, so fetch those instead of expecting them decoded.
  const images = await page.evaluate(() =>
    [...document.images].map((i) => ({
      src: i.currentSrc || i.src,
      state: !i.complete ? 'pending' : i.naturalWidth ? 'decoded' : 'broken',
    })),
  )
  for (const { src, state } of images) {
    if (state === 'broken')
      fail('images', path, `image failed to decode: ${src}`)
    if (state === 'pending') {
      const res = await request.get(src)
      if (!res.ok() || !res.headers()['content-type']?.startsWith('image/'))
        fail('images', path, `lazy image ${src} -> HTTP ${res.status()}`)
    }
  }
  const hidden = await page.$$eval(
    '[data-animate]:not(.is-visible)',
    (els) => els.length,
  )
  if (hidden)
    fail(
      'page',
      path,
      `${hidden} [data-animate] section(s) never revealed after scrolling`,
    )
  for (const error of errors) fail('page', path, error)

  const seo = await readSeo(page)
  if (seoChecks) checkSeo(path, seo)
  const links = await page.$$eval('a[href]', (as) =>
    as.map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent.trim().replace(/\s+/g, ' '),
    })),
  )
  await page.screenshot({
    path: join(shots, `page${path.replaceAll('/', '_') || '_'}.png`),
    fullPage: true,
  })
  await page.close()
  if (seoChecks && seo.og['og:image']) {
    const image = await request.get(toTarget(base, seo.og['og:image']).href)
    if (!image.ok() || !image.headers()['content-type']?.startsWith('image/'))
      fail(
        'seo',
        path,
        `og:image ${seo.og['og:image']} -> HTTP ${image.status()} ${image.headers()['content-type']}`,
      )
  }
  pass('page', path, `"${seo.title}" rendered, ${links.length} links`)
  return { path, seo, links }
}

function checkSeo(path, seo) {
  const expectedUrl = `${SITE_ORIGIN}${path}`
  if (seo.lang !== 'en') fail('seo', path, `html lang is "${seo.lang}"`)
  if (!seo.title?.includes('The Blonding Room'))
    fail('seo', path, `title "${seo.title}" lacks the brand`)
  if (seo.h1.length !== 1)
    fail('seo', path, `expected one <h1>, found ${seo.h1.length}`)
  if (seo.canonical !== expectedUrl)
    fail('seo', path, `canonical ${seo.canonical} != ${expectedUrl}`)
  if (seo.og['og:url'] !== expectedUrl)
    fail('seo', path, `og:url ${seo.og['og:url']} != ${expectedUrl}`)
  if (seo.og['og:title'] !== seo.title)
    fail('seo', path, 'og:title differs from <title>')
  if (!seo.description) fail('seo', path, 'meta description missing')
  else if (seo.description.length < 50 || seo.description.length > 160)
    warn(
      'seo',
      path,
      `meta description is ${seo.description.length} chars; search results show about 50-160`,
    )
  if (seo.og['og:description'] !== seo.description)
    fail('seo', path, 'og:description differs from meta description')
  if (seo.og['twitter:card'] !== 'summary_large_image')
    fail('seo', path, `twitter:card is ${seo.og['twitter:card']}`)
  if (!seo.og['og:image:alt']) fail('seo', path, 'og:image:alt missing')
  if (seo.robots?.includes('noindex'))
    fail('seo', path, `meta robots "${seo.robots}"`)
  for (const block of seo.jsonLd)
    if (block.parseError)
      fail('seo', path, `JSON-LD does not parse: ${block.parseError}`)
  if (!seo.og['og:image']) fail('seo', path, 'og:image missing')
}

// Every internal link lands on a 200 page, and every #fragment exists on it.
// `sitemap` pages must be linked from another page; `pages` also holds the 404 page.
async function checkLinks(ctx, pages, sitemap) {
  const byPath = new Map(
    pages.filter((p) => sitemap.includes(p.path)).map((p) => [p.path, p]),
  )
  const idsCache = new Map()
  const idsOn = async (path) => {
    if (!idsCache.has(path)) {
      const html = await (
        await ctx.request.get(new URL(path, ctx.base).href)
      ).text()
      idsCache.set(
        path,
        new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])),
      )
    }
    return idsCache.get(path)
  }
  const external = new Set()
  for (const { path, links } of pages) {
    for (const { href } of links) {
      if (/^(tel|sms|mailto):/.test(href)) continue
      const url = new URL(href, `${SITE_ORIGIN}${path}`)
      if (url.origin !== SITE_ORIGIN) {
        if (url.protocol !== 'https:')
          fail('links', path, `external link not https: ${href}`)
        external.add(url.href)
        continue
      }
      const res = await ctx.request.get(new URL(url.pathname, ctx.base).href)
      if (!res.ok()) fail('links', path, `${href} -> HTTP ${res.status()}`)
      if (
        url.hash &&
        res.ok() &&
        !(await idsOn(url.pathname)).has(url.hash.slice(1))
      )
        fail(
          'links',
          path,
          `${href}: no element with id "${url.hash.slice(1)}"`,
        )
    }
  }
  const unlinked = [...byPath.keys()].filter(
    (p) =>
      p !== '/' &&
      !pages.some(
        (pg) =>
          pg.path !== p &&
          pg.links.some((l) => {
            const url = new URL(l.href, `${SITE_ORIGIN}${pg.path}`)
            return (
              url.origin === SITE_ORIGIN &&
              url.pathname.replace(/\/?$/, '/') === p
            )
          }),
      ),
  )
  for (const p of unlinked)
    fail('links', p, 'page is in the sitemap but nothing links to it')
  pass(
    'links',
    '*',
    `internal links resolve; ${external.size} external links listed in report (not fetched)`,
  )
  return [...external].sort()
}

// Booking: every way a visitor books ends at the salon's real phone and email.
async function checkBooking(ctx, pages) {
  const contacts = pages.flatMap(({ path, links }) =>
    links
      .filter((l) => /^(tel|sms|mailto):/.test(l.href))
      .map((l) => ({ path, ...l })),
  )
  for (const c of contacts) {
    const ok = c.href.startsWith('mailto:')
      ? c.href === `mailto:${PROFILE.emailAddress}`
      : c.href.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') === PHONE_DIGITS
    if (!ok)
      fail(
        'booking',
        c.path,
        `${c.href} ("${c.text}") does not match client-profile.json`,
      )
  }
  const home = pages.find((p) => p.path === '/')
  for (const scheme of ['tel:', 'mailto:'])
    if (!home?.links.some((l) => l.href.startsWith(scheme)))
      fail('booking', '/', `no ${scheme} link on the homepage`)
  if (
    !home?.links.some((l) => l.href.startsWith('https://www.google.com/maps'))
  )
    fail('booking', '/', 'no Google Maps link on the homepage')

  const page = await ctx.browser.newPage({
    viewport: { width: 1280, height: 800 },
  })
  for (const [from, name] of [
    ['/', 'Book Now'],
    ['/services/', 'Get In Touch'],
    ['/404.html', 'Contact us'],
  ]) {
    await page.goto(new URL(from, ctx.base).href)
    // Scoped to <main> with an exact name, so a nav or footer link can't stand in for the CTA.
    await page.locator('main').getByRole('link', { name, exact: true }).click()
    const origin = new URL(ctx.base).origin
    await page
      .waitForURL(
        (u) =>
          u.origin === origin && u.pathname === '/' && u.hash === '#contact-us',
        { timeout: 5000 },
      )
      .catch(() => {})
    const url = new URL(page.url())
    const inView = await page
      .waitForFunction(
        () => {
          const el = document.getElementById('contact-us')
          const r = el?.getBoundingClientRect()
          return r && r.height > 0 && r.top < innerHeight && r.bottom > 0
        },
        null,
        { timeout: 5000 },
      )
      .then(
        () => true,
        () => false,
      )
    if (
      url.origin !== origin ||
      url.pathname !== '/' ||
      url.hash !== '#contact-us' ||
      !inView
    )
      fail(
        'booking',
        from,
        `"${name}" ended at ${url.pathname}${url.hash}, contact list in view: ${inView}`,
      )
    else
      pass(
        'booking',
        from,
        `"${name}" -> /#contact-us with phone/email in view`,
      )
  }
  await page.screenshot({ path: join(ctx.shots, 'booking_contact-us.png') })
  await page.close()
  pass(
    'booking',
    '*',
    `${contacts.length} tel/sms/mailto links match ${PROFILE.phoneNumber} / ${PROFILE.emailAddress}`,
  )
}

// True once a CSS transition on `selector` has finished (`metric` reads the same
// non-empty value on two polls in a row), false after 5s.
const succeeded = (promise) =>
  promise.then(
    () => true,
    () => false,
  )

function waitForSettled(page, selector, metric) {
  return succeeded(
    page.waitForFunction(
      ([selector, metric]) => {
        const el = document.querySelector(selector)
        const value =
          metric === 'height'
            ? String(el.getBoundingClientRect().height)
            : getComputedStyle(el)[metric]
        const key = `__settle:${selector}:${metric}`
        const settled =
          !['0', '', '0px'].includes(value) && value === window[key]
        window[key] = value
        return settled
      },
      [selector, metric],
      { polling: 150, timeout: 5000 },
    ),
  )
}

// Mobile menu, staff card navigation (ClientRouter), carousel and photo lightbox.
async function checkInteractions(ctx) {
  const mobile = await ctx.browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  await mobile.goto(new URL('/', ctx.base).href)
  const toggle = mobile.locator('[data-navbar-toggle]')
  await toggle.click()
  if (!(await waitForSettled(mobile, '#mobile-menu', 'height')))
    fail('interactions', '/ (mobile)', 'menu did not open')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true')
    fail(
      'interactions',
      '/ (mobile)',
      'menu toggle did not set aria-expanded=true',
    )
  await mobile.screenshot({ path: join(ctx.shots, 'mobile_menu-open.png') })
  await mobile.locator('#mobile-menu a', { hasText: 'Contact Us' }).click()
  await mobile.waitForURL(/#contact-us$/)
  if ((await toggle.getAttribute('aria-expanded')) !== 'false')
    fail('interactions', '/ (mobile)', 'menu stayed open after choosing a link')
  else
    pass(
      'interactions',
      '/ (mobile)',
      'menu opens, Contact Us link closes it and lands on #contact-us',
    )
  await mobile.close()

  const page = await ctx.browser.newPage({
    viewport: { width: 1280, height: 800 },
  })
  await page.goto(new URL('/', ctx.base).href)
  const card = page.locator('#profile-cards a[href^="/staff/"]').first()
  const href = await card.getAttribute('href')
  await card.scrollIntoViewIfNeeded()
  await card.click()
  await page.waitForURL(
    (u) => u.pathname.replace(/\/$/, '') === href.replace(/\/$/, ''),
  )
  // The slug is the name in kebab case (tayler -> "Tayler", jing-jing -> "Jing-Jing").
  const slug = href.split('/').filter(Boolean).pop()
  const named = await succeeded(
    page.waitForFunction(
      (slug) =>
        document
          .querySelector('h1')
          ?.textContent.trim()
          .toLowerCase()
          .replace(/\s+/g, '-') === slug,
      slug,
      { timeout: 5000 },
    ),
  )
  const h1 = (await page.locator('h1').first().textContent())?.trim()
  if (!named)
    fail(
      'interactions',
      href,
      `staff page heading is "${h1}", expected the name for "${slug}"`,
    )
  else pass('interactions', href, `staff card opened profile for "${h1}"`)

  await page.goto(new URL('/', ctx.base).href)
  const carousel = page.locator('#gallery-salon')
  const activeDot = () =>
    carousel
      .locator('.embla__dot')
      .evaluateAll((dots) =>
        dots.findIndex((d) => d.classList.contains('embla__dot--active')),
      )
  await carousel.scrollIntoViewIfNeeded()
  const before = await activeDot()
  await carousel.getByRole('button', { name: 'Next slide' }).click()
  const moved = await page
    .waitForFunction(
      (before) =>
        [...document.querySelectorAll('#gallery-salon .embla__dot')].findIndex(
          (d) => d.classList.contains('embla__dot--active'),
        ) !== before,
      before,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    )
  if (!moved)
    fail('interactions', '/', 'salon carousel did not advance on "Next slide"')
  else
    pass(
      'interactions',
      '/',
      `salon carousel advanced from slide ${before + 1} to ${(await activeDot()) + 1}`,
    )
  const thumb = page.locator('#gallery-salon a[data-pswp-width]').first()
  await thumb.scrollIntoViewIfNeeded()
  await thumb.click()
  const lightboxImage = page.locator('.pswp--open .pswp__img').first()
  const opened = await lightboxImage
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  if (!opened) fail('interactions', '/', 'salon gallery lightbox did not open')
  else {
    const decoded = await succeeded(
      page.waitForFunction(
        () =>
          [...document.querySelectorAll('.pswp--open .pswp__img')].some(
            (i) => i.complete && i.naturalWidth > 0,
          ),
        null,
        { timeout: 5000 },
      ),
    )
    if (!decoded) fail('interactions', '/', 'lightbox photo did not decode')
    // PhotoSwipe ignores Escape and Close until its open animation ends: wait for the backdrop fade to settle.
    if (!(await waitForSettled(page, '.pswp__bg', 'opacity')))
      fail('interactions', '/', 'lightbox backdrop never finished fading in')
    await page.screenshot({ path: join(ctx.shots, 'lightbox_open.png') })
    await page.keyboard.press('Escape')
    const closed = await page
      .locator('.pswp--open')
      .waitFor({ state: 'detached', timeout: 5000 })
      .then(
        () => true,
        () => false,
      )
    if (!closed) fail('interactions', '/', 'lightbox did not close on Escape')
    else
      pass(
        'interactions',
        '/',
        'salon gallery lightbox opens a full-size photo and closes on Escape',
      )
  }
  await page.close()
}

async function checkSiteFiles(ctx, sitemap, pages) {
  const robots = await (
    await ctx.request.get(new URL('/robots.txt', ctx.base).href)
  ).text()
  if (!robots.includes(`Sitemap: ${SITE_ORIGIN}/sitemap-index.xml`))
    fail('seo', '/robots.txt', 'missing Sitemap line')
  if (/Disallow:\s*\/\s*$/m.test(robots))
    fail('seo', '/robots.txt', 'disallows the whole site')
  const missing = await ctx.request.get(
    new URL('/this-page-does-not-exist', ctx.base).href,
  )
  if (
    missing.status() !== 404 ||
    !(await missing.text()).includes('Page not found')
  )
    fail(
      'page',
      '/this-page-does-not-exist',
      `expected HTTP 404 with the "Page not found" page, got HTTP ${missing.status()}`,
    )
  else
    pass(
      'page',
      '/this-page-does-not-exist',
      'HTTP 404 with the custom 404 page',
    )
  const titles = new Map()
  for (const p of pages)
    titles.set(p.seo.title, [...(titles.get(p.seo.title) ?? []), p.path])
  for (const [title, paths] of titles)
    if (paths.length > 1)
      fail('seo', paths.join(', '), `duplicate title "${title}"`)
  const home = pages.find((p) => p.path === '/')
  if (!home?.seo.jsonLd.some((b) => [b['@type']].flat().includes('HairSalon')))
    fail('seo', '/', 'no HairSalon JSON-LD')
  const services = pages.find((p) => p.path === '/services/')
  if (!services?.seo.jsonLd.some((b) => b['@type'] === 'FAQPage'))
    fail('seo', '/services/', 'no FAQPage JSON-LD')
  pass(
    'seo',
    '*',
    `${sitemap.length} sitemap URLs, robots.txt, titles unique, structured data present`,
  )
}

// ---------------------------------------------------------------- run

const { problems, pw } = doctor()
if (problems.length) {
  for (const p of problems) console.error(`doctor: ${p}`)
  process.exit(2)
}
if (args.doctor) process.exit(0)

if (!args.url && !args['no-build']) {
  console.log('build: pnpm build')
  execFileSync('pnpm', ['build'], {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
}

const runDir = resolve(
  args.out ??
    join(ROOT, 'verify-output', new Date().toISOString().replace(/[:.]/g, '-')),
)
const shots = join(runDir, 'screenshots')
mkdirSync(shots, { recursive: true })

const server = args.url ? null : await serveDist()
const base = args.url ?? `http://127.0.0.1:${server.address().port}`
console.log(`target: ${base}`)
const browser = await pw.chromium.launch()
const request = await pw.request.newContext()
const ctx = { browser, request, base, shots }

try {
  const sitemap = await sitemapPaths(request, base)
  const pages = []
  for (const path of [...new Set(['/', ...sitemap])])
    pages.push(await checkPage(ctx, path))
  // The 404 page is not in the sitemap and its canonical is not meant to be indexed.
  const notFound = await checkPage(ctx, '/404.html', { seoChecks: false })
  const external = await checkLinks(ctx, [...pages, notFound], sitemap)
  await checkBooking(ctx, [...pages, notFound])
  await checkInteractions(ctx)
  await checkSiteFiles(ctx, sitemap, pages)
  writeFileSync(
    join(runDir, 'report.json'),
    JSON.stringify(
      {
        base,
        ok: findings.length === 0,
        findings,
        warnings,
        passes,
        external,
        pages: pages.map(({ path, seo }) => ({ path, seo })),
      },
      null,
      2,
    ),
  )
} catch (error) {
  fail('runner', '-', error.stack ?? String(error))
  writeFileSync(
    join(runDir, 'report.json'),
    JSON.stringify({ base, ok: false, findings, warnings, passes }, null, 2),
  )
} finally {
  await browser.close()
  await request.dispose()
  server?.close()
}

for (const p of passes)
  console.log(`PASS ${p.check.padEnd(12)} ${p.where}  ${p.message}`)
for (const w of warnings)
  console.log(`WARN ${w.check.padEnd(12)} ${w.where}  ${w.message}`)
for (const f of findings)
  console.log(`FAIL ${f.check.padEnd(12)} ${f.where}  ${f.message}`)
console.log(
  `\n${findings.length ? `FAILED: ${findings.length} finding(s)` : 'OK: all checks passed'}  evidence: ${runDir}`,
)
process.exit(findings.length ? 1 : 0)
