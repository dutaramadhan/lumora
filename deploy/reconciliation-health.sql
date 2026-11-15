-- Run with a read-only monitoring role. Return aggregate counts only.
SELECT count(*) FILTER (
         WHERE state='WAITING' AND next_run_at<clock_timestamp()-interval '5 minutes'
       ) AS overdue_jobs,
       count(*) FILTER (
         WHERE state='RUNNING' AND lease_until<clock_timestamp()
       ) AS expired_leases,
       count(*) FILTER (
         WHERE state IN ('WAITING','REVIEW') AND last_reason='PROVIDER_UNAVAILABLE'
       ) AS provider_unavailable,
       count(*) FILTER (WHERE state='REVIEW') AS review_jobs
FROM lumora.payment_reconciliation_tasks;
