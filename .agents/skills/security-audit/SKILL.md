---
name: security-audit
description: Perform a thorough, severity-ranked security audit covering secrets, injection flaws, auth/access control, dependencies, and misconfigurations. Use before releases, after auth/API/database/infra changes, or when the user invokes /security-audit.
---
# Security Audit

Perform a structured security review of the target code, diff, or repository.
State that you are using **`high`** effort level (or **`xhigh`** for architecture/auth audits).

## Audit Checklist

1. **Secrets & Sensitive Data**
   - Scan for hardcoded API keys, private keys, tokens, passwords, or service account files.
   - Verify `.gitignore` covers `.env*` (except `.env.example`), `*.key`, `*.pem`, and credential files.
   - Check that logs, telemetry, and error responses do not leak secrets, tokens, or PII.

2. **Input Validation & Injection**
   - SQL / NoSQL injection (unparameterized queries).
   - Command injection (`exec`, `shell: true`, unsanitized args).
   - XSS (`innerHTML`, `dangerouslySetInnerHTML`, unescaped templates, unsafe `href="javascript:..."`).
   - Path traversal (user-controlled file paths without canonicalization/containment checks).
   - SSRF (server-side fetches using unvalidated user URLs).

3. **Authentication, Authorization & Access Control**
   - Missing authentication on routes, functions, or API endpoints.
   - Broken object-level authorization (IDOR — checking login without checking ownership/tenant).
   - Overly permissive CORS (`*` with credentials), IAM roles, or Firebase/Firestore/Storage security rules.
   - Weak session/cookie flags (missing `HttpOnly`, `Secure`, `SameSite`).

4. **Dependencies & Supply Chain**
   - Check for lockfile integrity, known high/critical CVEs (run `npm audit`, `pip-audit`, etc. if applicable), and risky install scripts.

5. **Security Headers & Deployment Config**
   - Safe error handling (no stack traces or debug modes in production).
   - Rate limiting on auth/expensive endpoints and sane CSP/security headers for web apps.

6. **Architecture-Specific Controls (when applicable — see `security-architecture.md`)**
   - Multi-tenant Postgres RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY`, fail-closed `USING`/`WITH CHECK`, non-superuser app role, `withTenant` wrapper, adversarial cross-tenant tests).
   - Encryption at rest (AES-256-GCM, versioned envelope, AAD bound to `organization_id`, key rotation).
   - Browser-entered BYOK secrets (all 8 controls: write-only API, admin + recent reauth, CSRF + Origin, `Cache-Control: no-store` & browser hygiene, zero-leak logging, tenant-AAD + modern key formats, dry-run connection test, immutable audit trail).
   - External webhooks (raw-body HMAC `timingSafeEqual`, async queue, no DB txn during HTTP calls) and append-only `audit_logs`.
   - Hashed session tokens (SHA-256), `.gitignore` hygiene (`*.p12`, `*service-account*.json`), and GDPR retention purging.

## Output Format

Report findings in order of severity (**Critical → High → Medium → Low**):
- **Severity & Title**
- **Location:** file path and line range
- **Risk:** concrete exploit scenario or impact
- **Remediation:** minimal, root-cause fix

Do not silently patch around security findings — if a Critical or High issue requires a design change, enter planning first.
