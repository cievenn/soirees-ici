import { getCheckout } from './sumupService.js';
import { getDb } from '../db/database.js';
import { sendClientPaymentConfirmation, sendAdminPaymentAlert } from './emailService.js';

// ============================================================
// Logique partagée : confirmer un paiement SumUp.
// Utilisée par le webhook (temps réel), la route /merci (solution
// de secours navigateur) et le cron de secours (filet de sécurité).
// Retourne { confirmed: boolean, ... } — jamais d'exception métier,
// seulement en cas d'erreur réseau/API imprévue.
// ============================================================
export async function confirmSumUpPayment(checkoutId, sourceLabel = 'SumUp') {
  // Vérification sécurisée : récupérer le checkout réel depuis l'API SumUp
  // (on ne fait jamais confiance à un payload entrant seul).
  const checkout = await getCheckout(checkoutId);

  if (checkout.status !== 'PAID') {
    console.log(`ℹ️ Paiement SumUp ignoré (statut: ${checkout.status}) pour checkout ${checkoutId}`);
    return { confirmed: false, status: checkout.status };
  }

  // Extraire l'order_id depuis la référence (format : "ORDER-{id}")
  const orderId = checkout.checkout_reference?.replace('ORDER-', '');
  if (!orderId) {
    console.error(`❌ Impossible d'extraire l'order_id depuis checkout_reference: ${checkout.checkout_reference}`);
    return { confirmed: false, error: 'order_id manquant' };
  }

  const db = getDb();

  // Vérifier si la commande est déjà approuvée (idempotence — important
  // car webhook, /merci et cron peuvent tous appeler cette fonction pour
  // le même checkout).
  const existingOrder = db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
  if (existingOrder?.status === 'APPROVED') {
    console.log(`ℹ️ Commande #${orderId} déjà approuvée — mise à jour ignorée`);
    return { confirmed: true, orderId, alreadyConfirmed: true };
  }

  const now = new Date().toISOString().replace('T', ' ').split('.')[0];
  const deadline = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').split('.')[0];

  const result = db.prepare(`
    UPDATE orders
    SET status = 'APPROVED', approved_at = ?, modification_deadline = ?, updated_at = datetime('now')
    WHERE sumup_checkout_id = ? AND id = ? AND status != 'APPROVED'
  `).run(now, deadline, checkoutId, orderId);

  // Si aucune ligne modifiée, quelqu'un d'autre (webhook/cron concurrent) a déjà
  // fait la mise à jour entre le SELECT et l'UPDATE — on s'arrête là, idempotence garantie.
  if (result.changes === 0) {
    console.log(`ℹ️ Commande #${orderId} déjà traitée entre-temps — pas de doublon.`);
    return { confirmed: true, orderId, alreadyConfirmed: true };
  }

  db.prepare(`
    INSERT INTO audit_log (order_id, action, details, ip_address)
    VALUES (?, 'PAYMENT_RECEIVED', 'Paiement SumUp confirmé, réservation définitive.', ?)
  `).run(orderId, sourceLabel);

  console.log(`✅ Paiement SumUp confirmé pour la commande #${orderId} (via ${sourceLabel})`);

  // Récupérer l'order et les items pour les emails
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const items = db.prepare(`
    SELECT oi.*, e.name as equipment_name
    FROM order_items oi
    JOIN equipment e ON e.id = oi.equipment_id
    WHERE oi.order_id = ?
  `).all(orderId);

  // Envoyer les emails de confirmation (async, ne bloque pas la réponse)
  sendClientPaymentConfirmation(order, items).catch(err =>
    console.error('Email confirmation (client):', err.message)
  );
  sendAdminPaymentAlert(order, items).catch(err =>
    console.error('Email alerte paiement (admin):', err.message)
  );

  return { confirmed: true, orderId };
}
