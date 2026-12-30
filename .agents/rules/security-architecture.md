---
trigger: model_decision
description: "Binding Security & Architecture Rules — apply whenever a project involves multi-tenant customer data (Postgres RLS), encryption at rest (AES-256-GCM), browser-entered BYOK API keys/secrets in web settings, SSRF-exposed fetches, HTTP security headers/CSP, external webhooks, immutable audit logs, or SaaS web backend architecture."
---
## Binding Security & Architecture Rules (applies when the project's architecture uses these capabilities)

Apply each section whenever a project is designed with that architectural need (for example: multi-tenant customer data, browser-entered BYOK API keys in web settings, encryption at rest, external webhooks, SSRF-exposed fetches, or a SaaS web backend). Where a section applies, these rules are non-negotiable defaults — deviations require a documented architectural decision.

### 1. Multi-Tenant Isolation (Highest Priority)
A cross-tenant data leak is the most severe possible bug — worse than downtime.
- Every table containing customer data MUST have:
  - `organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE`
  - `ALTER TABLE <table> ENABLE ROW LEVEL SECURITY;`
  - `ALTER TABLE <table> FORCE ROW LEVEL SECURITY;`
  - Fail-closed policy (both `USING` and `WITH CHECK`):
    `organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid`
- The application MUST connect as a dedicated non-superuser role (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`). Superuser credentials are used only for migrations.
- Every customer-data query MUST run inside a central tenant wrapper (`withTenant(db, organizationId, fn)`) that sets transaction-local `app.current_organization_id` via `set_config(..., true)`.
- Repositories MUST also filter explicitly by `organization_id` as defense-in-depth alongside RLS.
- Cross-tenant lookups (e.g., webhook routing, login, session lookup) may ONLY use narrow `SECURITY DEFINER` SQL functions (`SET search_path = public`, `REVOKE ALL FROM PUBLIC`, minimal return columns — never secrets or content).
- Include adversarial integration tests proving Tenant B cannot read, insert, update, or delete Tenant A's data.

### 2. Encryption at Rest
- All third-party tokens, OAuth refresh tokens, and customer API keys MUST be encrypted before storage using **AES-256-GCM** with a random 12-byte IV, 16-byte auth tag, versioned envelope (`enc:v1:<keyId>:<iv>:<tag>:<ciphertext>`), and **AAD bound to `organization_id`**.
- Master encryption keys come exclusively from environment variables or a KMS — never committed to git.
- Support zero-downtime key rotation (`rotate()`). Never write plaintext secrets to the database.

### 3. Browser-Entered BYOK Secret Security Standard (8-Point Rule)
Whenever an admin enters, rotates, or deletes a customer API key / credential in a browser UI, all 8 controls are mandatory:
1. **Write-only API:** `GET` and `PUT` endpoints MUST never return saved credentials (return only safe metadata such as `configured`, `provider`, `model`, `updatedAt`).
2. **Admin-only + Recent Re-authentication:** Restrict credential writes/deletes to `role === 'admin'` (`403` for lower roles) and require a fresh login session (default ≤ 15 minutes; `403 { error: 'reauth_required' }` otherwise).
3. **CSRF & Origin Protection:** Require a per-session `X-CSRF-Token` verified with `crypto.timingSafeEqual` and validate `Origin` against the configured app origin (alongside `HttpOnly; SameSite=Lax; Secure` cookies).
4. **Browser & Transport Hygiene:** Set `Cache-Control: no-store` and `Pragma: no-cache` on settings endpoints. Use `<input type="password" autocomplete="off" spellcheck="false">`, clear the input immediately after submit, keep CSRF tokens in memory only, and never store secrets in URL params, `localStorage`, or `sessionStorage`.
5. **Zero-Leak Logging & Error Redaction:** Redact `req.body.credentials`, `req.headers.authorization`, `req.headers.cookie`, `*.accessToken`, `*.credentials`, `*.encryptedAccessToken`, and `*.encryptedCredentials` in structured logs and error reporters. Never echo submitted secrets in validation or upstream error responses.
6. **Tenant-AAD Encryption + Modern Auth Formats:** Encrypt with `aad = organization_id`. Reject deprecated legacy key formats (e.g., for Google Gemini, reject `AIza...` keys and require Vertex AI service-account JSON auth keys in an EU region).
7. **Dry-Run Connection Test + Spend-Cap Guidance:** Support testing credentials outside any DB transaction before saving so invalid keys never overwrite a working configuration. Display UI guidance recommending dedicated, scoped keys with monthly spend caps.
8. **Immutable Audit Trail:** Log secret lifecycle events (`ai_config_updated`, `ai_config_deleted`, etc.) with `actor_id` and metadata — never the secret value.

### 4. SSRF, XSS, Security Headers & Input Validation
- **SSRF Defense:** All server-side fetches of external/user-supplied URLs MUST enforce:
  - `https:` protocol only and no embedded credentials (`user:pass@`).
  - Block `localhost`, `*.localhost`, `*.local`, `*.internal`, and all private/loopback/link-local/CGNAT/metadata IPv4 & IPv6 ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`, `fc00::/7`, `fe80::/10`, `::ffff:*`).
  - DNS resolution check (`dns.lookup(..., { all: true })`) verifying every resolved IP is public before fetching (prevents DNS rebinding).
  - `redirect: 'error'`, expected `Content-Type` check (e.g. `image/*`), timeout, and strict response byte cap.
- **HTTP Security Headers:** Set globally via response hook:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=()`
  - Strict `Content-Security-Policy` on all HTML views (`frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`).
- **XSS Prevention:** Escape all dynamic text rendered into HTML, never use inline `onclick=` handlers, and use delegated `addEventListener` listeners with `data-*` attributes.
- **Input & Payload Limits:** Validate all UUID route parameters before querying the DB (`400`, never `500`) and enforce explicit `bodyLimit` on public webhook endpoints (e.g., `256 KiB`).

### 5. Webhooks, Async Processing & Immutable Audit Logs
- Verify webhook HMAC signatures against the **exact raw request body** using `crypto.timingSafeEqual`.
- Return `200 OK` fast and process asynchronously via a durable queue with retries, exponential backoff, deduplication, and dead-letter handling.
- Never hold a database transaction open during external HTTP calls.
- Never fail silently on AI/external errors — route failures to a manual review queue with explicit failure status.
- `audit_logs` MUST be append-only (`SELECT, INSERT` only for the app DB role). Log pre-action and post-action states as separate immutable rows.

### 6. Secret Hygiene, Dependencies & Data Retention
- `.gitignore` MUST exclude `.env`, `.env.*` (except `!.env.example`), `*.pem`, `*.key`, `*.p12`, and `*service-account*.json`.
- Hash opaque session tokens with SHA-256 before storing in the database — never store raw session tokens.
- Keep zero Critical or High runtime vulnerabilities (`pnpm audit --audit-level=high`).
- Implement automated tenant-scoped retention purging for personal data (GDPR data minimization) and verify backup/restore preserves `FORCE ROW LEVEL SECURITY` on all tenant tables.
