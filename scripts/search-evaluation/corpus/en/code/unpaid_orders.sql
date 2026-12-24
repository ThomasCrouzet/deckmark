-- Orders that shipped more than thirty days ago and have no payment.
SELECT o.id, o.customer_name, o.shipped_at, o.total_cents
FROM orders AS o
LEFT JOIN payments AS p ON p.order_id = o.id
WHERE p.id IS NULL
  AND o.shipped_at < CURRENT_DATE - INTERVAL '30 days'
ORDER BY o.shipped_at;
