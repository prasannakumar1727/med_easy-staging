# Regulatory decision register (all items OPEN / PENDING APPROVAL)

No licence, approval or compliance certification is claimed. Each row needs qualified Indian regulatory counsel.
| Area | Open decision | Code behaviour meanwhile |
|---|---|---|
| Drugs and Cosmetics Act/Rules; TN State Licensing Authority | Is the marketplace model permitted for online sale of medicines? | Rx sales gated by `RX_MEDICINE_SALES_ENABLED` (default false) |
| Pharmacy licence verification | Process and evidence | Admin cannot verify without a `verified` licence row; humans must check with the authority |
| Pharmacist qualification | Registration check process | Rx review requires `pharmacist_credentials.verified` (set manually) |
| Prescription handling/retention | Rules, retention period | Private storage, audit on every view; no retention job yet |
| Consumer protection / e-commerce | Disclosures, grievance officer | Not implemented |
| DPDP | Notice text, consent records, deletion, breach process | Consent rows recorded; draft notice text only; no deletion tooling. DPDP compliance NOT claimed |
| Payments/marketplace | Seller of record, settlement, refunds | Mock provider; no settlement tables; commission not hardcoded |
| "NTG" | Undefined business term | Intentionally not implemented |
