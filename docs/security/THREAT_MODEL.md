# Threat model (summary)

| Threat                           | Mitigation implemented                                                    | Evidence           |
| -------------------------------- | ------------------------------------------------------------------------- | ------------------ |
| IDOR / cross-tenant access       | membership-derived scope; 404 on foreign ids                              | security tests 1-3 |
| Overselling / double reserve     | `SELECT ... FOR UPDATE` on batches, DB CHECK constraints, idempotency key | test 13, 14        |
| Forged / replayed payment events | HMAC over raw body, unique provider event id, amount check                | tests 9, 10        |
| WhatsApp link abuse              | single-use, 30 min, hashed token; login + membership still required       | tests 11, 12       |
| Session theft / CSRF             | HttpOnly cookie, hashed server session, CSRF header, rotation on login    | tests 7, 8         |
| Brute force                      | per-account lockout, per-IP throttle on login                             | tests              |
| Malicious upload                 | magic-byte sniffing, 5 MB cap, quarantine key, scanner boundary           | test 17            |
| Info leakage                     | uniform error envelope, no stack traces                                   | test 18            |
| Ledger/audit tampering           | DB triggers forbid UPDATE/DELETE                                          | test               |

**Not mitigated yet:** PostgreSQL RLS, password reset, MFA enrolment UI, re-authentication for critical actions, real malware scanner, S3 private storage with signed URLs, dependency/secret scanning in CI (configured, not executed here), WAF/DDoS, key rotation.
