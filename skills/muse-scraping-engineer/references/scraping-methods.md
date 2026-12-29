# Scraping method selection

## Decision order

1. Official documented API — most stable, intended for this use.
2. Embedded structured data already on the page (JSON-LD, Open Graph, `__NEXT_DATA__`/`__NUXT__`/`window.__*__` blobs) — often has the exact data without any extra request.
3. Verified permitted public JSON endpoint found during investigation (see `api-investigation.md`) — only after it's actually been requested and confirmed, not just spotted in a script.
4. HTML parsing (cheerio) — when the data is only in rendered-looking markup but the raw HTTP response already contains it (check with a plain request before assuming you need a browser).
5. Browser automation (Playwright) — only when the raw HTTP response genuinely lacks the data and it only appears after client-side JavaScript runs. Confirm this before reaching for it; it's the slowest and most fragile option.

## HTTP (fetch/axios)

- Validate URL and hostname before requesting (`new URL(targetUrl)`, reject unsupported protocols).
- Set an explicit timeout on every request.
- Follow normal redirects; cap redirect count.
- Check status and content type before parsing — don't assume every response is JSON just because JSON was expected.
- Use only necessary, non-sensitive headers (a realistic `User-Agent`/`Accept` is fine; don't forge headers specifically to defeat bot detection).
- For multiple requests (pagination/batch), bound concurrency (e.g. with `p-limit`) and add spacing between requests.

## Cheerio (HTML parsing)

- Inspect the actual HTML first — don't guess selectors from how the page looks visually.
- Prefer stable, semantic selectors and structured data (`[itemprop=...]`, `data-*` attributes, JSON-LD) over deep/fragile CSS paths tied to a specific CSS framework's class names, which change often.
- Handle missing elements: `$(selector).first().text().trim() || null`, not an assumption that the selector always matches.
- Normalize whitespace carefully (`.text().replace(/\s+/g, ' ').trim()` where needed).
- Resolve relative URLs with `new URL(href, baseUrl)`.
- For lists, iterate with `.each()` and skip/record malformed items instead of letting one bad item throw and drop the whole result.

## Playwright (browser automation)

- Use meaningful locator waits (`page.waitForSelector`, `waitForResponse`) rather than arbitrary `page.waitForTimeout` sleeps.
- Always close the browser/context/page in `finally`, even on error, to avoid leaking processes.
- Prefer `waitUntil: 'domcontentloaded'` or a specific selector wait over `'networkidle'` unless the target genuinely needs it (networkidle is slow and sometimes never fires on pages with polling/analytics).
- Never use browser automation to defeat access controls, CAPTCHAs, or anti-bot measures — if the page requires that to load, stop and report it rather than finding a workaround.
- For paginated/infinite-scroll pages, prefer triggering the site's own "next page"/"load more" control or intercepting its underlying API call over simulating raw scroll-and-hope.

## Concurrency and politeness

- Use `p-limit` (or an equivalent bounded queue) for any scraper issuing more than a few requests, so the target isn't hit with unbounded parallel load.
- Add a small delay between sequential requests to the same host when no official rate limit is documented.
- Respect `robots.txt` disallow rules and `Crawl-delay` where applicable, and back off immediately on HTTP 429 or a visible rate-limit/challenge response.
