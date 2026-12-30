# MedEasy — Post-Pilot Roadmap (P2 Deferred Items)

These capabilities are intentionally deferred until after the ~50-user controlled pilot validates core ordering, multi-pharmacy fulfilment, delivery, reconciliation, and compliance workflows:

1. **Automated payment gateway & payouts** — Replace manual UPI QR/screenshot verification and UTR settlement entry with a live Indian PSP adapter (Razorpay / Cashfree) supporting automated UPI capture, instant partial refunds, Route/X settlements, and automated T+1 bank payouts.
2. **Full WhatsApp Business Cloud API automation** — Approved message templates, order status push webhooks, and automatic chronic refill reminder dispatch.
3. **Live GPS tracking & route optimisation** — Embedded Google Maps SDK, live rider location pings, ETA calculation, and multi-stop consolidated pickup routing.
4. **Native mobile applications** — Dedicated Android/iOS apps for customers and delivery partners (push notifications, camera scanning, background location).
5. **Automated licence & pharmacist council verification** — API integration with state drug licensing / pharmacy council registries where available.
6. **Enterprise observability & infrastructure** — Terraform/IaC, multi-AZ RDS + Redis clusters, OpenTelemetry tracing, Prometheus/Grafana dashboards, Sentry error tracking, and SIEM log aggregation.
7. **Advanced analytics & financial reporting** — Cohort retention, unit-economics dashboards, GST/TCS reconciliation exports, and automated bank-statement matching.
8. **PostgreSQL Row Level Security (RLS) & least-privilege DB roles** — Separate migration/owner role from runtime read/write app role and enforce DB-level tenant policies.
