---
trigger: always_on
description: "Baseline security standards: no hardcoded secrets, input validation, injection prevention, least privilege, and safe error handling."
---
## Security Baseline (applies to ALL code and config)

Security is non-negotiable. Apply these invariants to every change:

### Secrets & credentials
- **Never hardcode secrets** (API keys, private keys, tokens, passwords, service account JSON) in source code, config files, tests, or git history.
- Read secrets from environment variables or a secret manager; keep local secrets in gitignored `.env` / `.env.local` files only.
- Never log secrets, authorization headers, session tokens, or raw PII.

### Input validation & injection prevention
- Treat all external input (HTTP params/body, headers, URLs, uploaded files, CLI args, webhook payloads) as untrusted — validate schema, types, length, and allowed values at the boundary.
- Use parameterized queries / prepared statements for SQL and safe APIs for NoSQL — never concatenate untrusted input into queries.
- Never pass unsanitized user input to shell commands (`exec`, `spawn` with `shell: true`), `eval`, or raw HTML (`innerHTML`, `dangerouslySetInnerHTML`).
- Validate URLs and file paths against SSRF (block private/metadata IPs) and path traversal (`..` escaping allowed directories).

### Auth, authorization & least privilege
- Enforce authentication **and** object-level authorization (prevent IDOR) on the server for every protected action — never rely on client-side checks alone.
- Apply least privilege to IAM roles, API tokens, CORS origins, and database rules (e.g., never ship wide-open Firestore/Storage `allow read, write: if true` rules).

### Error handling & dependencies
- Return generic, safe error messages to clients; keep stack traces and internal details in server-side logs only.
- Prefer well-maintained packages, commit lockfiles, and run a deeper `/security-audit` before releases or after auth/API/infrastructure changes.
