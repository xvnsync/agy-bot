# Public API investigation

Use official API documentation, public HTML and embedded state, openly served scripts, authorized HAR/network inspection, and verifiable permitted requests.

## Investigation steps

1. Check for official API docs first (site's `/developers`, `/api`, or published OpenAPI/Swagger spec). This beats reverse engineering every time — it's documented, stable, and intended for this use.
2. If no official API, inspect the page's own network requests (via a network/HAR capture tool when available) for the exact call the front-end makes to render the data you need. Note the request as it actually happened, not as it's assumed to work.
3. Check embedded state before assuming an API call is needed at all — `<script type="application/ld+json">`, Open Graph meta tags, and inline blobs (`__NEXT_DATA__`, `__NUXT__`, `window.__INITIAL_STATE__`) often contain the same data server-rendered, reachable with a single plain request.
4. For each candidate endpoint, record (redact secrets):
   - Method (GET/POST/etc.)
   - Full URL and query parameters
   - Body shape, if any
   - Required non-sensitive headers (e.g. `Accept`, `Referer` if the API actually checks it)
   - Response content type
   - Exact field paths needed from the response
   - Whether authentication is required, and if so, whether it's something the user is legitimately authorized to supply (their own API key/token) — never a login/session bypass
5. A string found in a JavaScript bundle, a guessed URL pattern, or a request seen once is only a candidate endpoint — it is not proof until it's actually requested with the exact method/params and the response is inspected and matches expectations.
6. Re-verify pagination/cursor parameters the same way: don't assume `?page=2` works until it's been requested and produced a different, correctly-shaped page.
7. Never invent routes, parameters, signatures, tokens, payloads, or model/field names. If a field can't be verified, say that plainly instead of filling it in with a plausible guess.
8. Use environment variables for legitimate API keys; never hardcode them, and never ask the user to paste a secret into chat.

## Reporting findings

When writing up the investigation, separate clearly:

- **Verified** — requested and observed directly (include the method/URL/status that confirmed it).
- **Hypothesis** — plausible but not yet tested (state explicitly that it needs verification, don't present it as fact).

A scraper built entirely on hypotheses should say so, with a recommendation for what to test first.
