# Runbook (minimal)

Health: `GET /api/v1/health` (liveness), `/health/ready` (DB). Logs: JSON errors with requestId. Failed BullMQ jobs stay in the `failed` set of `refill-reminders`. Re-running the tick is safe. Stuck `PENDING_PAYMENT` orders are not auto-expired yet (see REMAINING_WORK).
