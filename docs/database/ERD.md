# ERD (core)

```mermaid
erDiagram
  users ||--o{ user_sessions : has
  users ||--o{ pharmacy_memberships : belongs
  pharmacies ||--o{ pharmacy_memberships : staff
  pharmacies ||--o{ pharmacy_listings : lists
  medicines ||--o{ pharmacy_listings : is
  pharmacy_listings ||--o{ inventory_batches : stocked_as
  inventory_batches ||--o{ stock_reservations : reserved_by
  users ||--o{ orders : places
  orders ||--|{ fulfilment_orders : split_into
  fulfilment_orders ||--|{ order_items : contains
  order_items ||--o{ stock_reservations : holds
  orders ||--o{ payments : paid_by
  payments ||--o{ refunds : refunded_by
  users ||--o{ chronic_refill_plans : owns
  chronic_refill_plans ||--o{ chronic_refill_items : has
```

Source of truth: `apps/api/db/migrations/*.sql` (001 generated tables, 002 constraints/triggers).
