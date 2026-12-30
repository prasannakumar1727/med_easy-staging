# Incident response (starter, unreviewed)

1. Detect: `security_events`, `audit_events`, failed BullMQ jobs, error logs with requestId.
2. Contain: revoke sessions (`UPDATE user_sessions SET "revokedAt"=now()`), rotate `SESSION_SECRET`/`PAYMENT_WEBHOOK_SECRET`, disable a pharmacy (`verificationStatus='SUSPENDED'`).
3. Assess: audit trail is append-only (DB trigger). Prescription views are audited.
4. Notify: personal-data breach duties under DPDP need legal review (NOT implemented or assessed).
5. Recover and review: restore per BACKUP_RECOVERY.md; write a post-incident report.
