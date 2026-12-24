-- Commandes expédiées depuis plus de trente jours et sans paiement.
SELECT c.id, c.nom_client, c.expediee_le, c.total_centimes
FROM commandes AS c
LEFT JOIN paiements AS p ON p.commande_id = c.id
WHERE p.id IS NULL
  AND c.expediee_le < CURRENT_DATE - INTERVAL '30 days'
ORDER BY c.expediee_le;
