# Backup and recovery (plan, not exercised)

Use managed PostgreSQL (e.g. RDS) with encrypted automated backups and PITR; test restore quarterly into a scratch instance and run `db:migrate` + smoke tests. Object storage versioning for prescriptions. No backup was executed during authoring.
