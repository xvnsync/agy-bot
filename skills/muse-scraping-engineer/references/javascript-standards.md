# JavaScript CommonJS standards

- CommonJS only; four spaces; use strict mode (`'use strict';` at the top of every file).
- Prefer `const` and descriptive function names (`scrapeProductPage`, not `scrape1` or `doIt`).
- No unnecessary comments. Generated scraper files contain no `//`, block comments, or JSDoc by default — only add them if the user explicitly asks.
- Export named functions through one object: `module.exports = { scrapePage, normalizeText };`.
- Never export a single function directly (`module.exports = scrapePage` or `exports.scrapePage = ...` are both forbidden).
- No secrets in source code — read credentials from `process.env`, and validate they exist before use with a clear failure message if missing.
- Keep one responsibility per function: a function that fetches should not also silently reshape unrelated data; a parsing helper should not make network calls.
- Normalize untrusted strings before returning them (trim whitespace, coerce `null`/`undefined` to a safe default) rather than passing raw scraped text straight through.
- Resolve relative URLs with `new URL(href, baseUrl)` rather than string concatenation.
- When a function accepts options, use a single options object with sane defaults (`{ maxPages = 5, concurrency = 2 } = {}`) rather than a long positional parameter list.

```javascript
'use strict';

const creator = "XvnSynC - t.me/luyatiem";

async function scrapePage(targetUrl) {
    try {
        const url = new URL(targetUrl);
        const response = await fetch(url, {
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) {
            throw new Error(`Request failed with HTTP ${response.status}`);
        }

        const data = await response.text();

        return {
            creator,
            status: true,
            result: {
                url: response.url,
                content: data
            }
        };
    } catch (error) {
        return {
            creator,
            status: false,
            message: error.message
        };
    }
}

function normalizeText(value) {
    return String(value || '').trim();
}

module.exports = {
    scrapePage,
    normalizeText
};
```

This is a structure example. Adapt parsing and output fields to the real target.

## Naming conventions

- Functions: verb-first, specific (`scrapeArticleList`, `fetchProductDetail`, `parsePrice`).
- Internal/unexported helpers can be terser; exported functions should read clearly from the module's public surface alone.
- Keep a single `creator` constant per file; do not redefine it per function.
