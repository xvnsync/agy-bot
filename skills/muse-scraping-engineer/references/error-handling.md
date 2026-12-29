# Error handling

## Classify by layer

- DNS/TLS/connection (`ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, certificate errors): connectivity or host issue, not a parsing bug.
- Timeout (`AbortError`, `ETIMEDOUT`): server or network did not respond in time; don't silently retry forever.
- HTTP 400: malformed request or unsupported input — check what was actually sent.
- HTTP 401/403: authentication or permission restriction; do not bypass, do not retry blindly, report it as access-restricted.
- HTTP 404: missing or removed resource; don't treat as a transient error.
- HTTP 429: rate limit; stop or back off respectfully (use `Retry-After` if present), never evade by rotating identity to dodge the limit.
- HTTP 5xx: server failure; bounded retry with backoff may be appropriate.
- HTML/challenge page instead of expected JSON: inspect content type and body for an error page, consent wall, or anti-bot challenge — treat as "can't verify data here," not as a parsing failure to work around by force.
- Valid response but empty/changed selector result: inspect current HTML and selector assumptions before assuming the request itself failed — the page structure may have changed.
- Malformed/unexpected JSON shape: validate shape before reading nested fields; a missing field should degrade to `null`/default, not throw past the caller.

## Retry policy

- Only retry transient classes: network errors, timeouts, HTTP 429 (respecting `Retry-After` if given), and HTTP 5xx.
- Never retry 4xx errors other than 429 — they won't succeed on repetition.
- Cap retries (e.g. 2–3 attempts) with increasing backoff (e.g. exponential with jitter), not a fixed tight loop.
- Make the retry/backoff bound visible in the code (a constant or parameter), not a magic inline number repeated in multiple places.

## General rules

- Validate inputs before making the request, not after a failure forces you to notice.
- Bound every timeout and retry count explicitly.
- Avoid logging secrets, cookies, or full authorization headers, even in error messages.
- Never convert a failed request into a fake success result — a caller must be able to trust `status: true` means real data was obtained.
- When multiple items are being processed (pagination/batch), one item's failure should not silently corrupt or omit from the overall result without indication — surface partial failures explicitly.
