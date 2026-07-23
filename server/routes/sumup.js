import { Router } from 'express';
import express from 'express';
import { getCheckout } from '../services/sumupService.js';
import { getDb } from '../db/database.js';
import { sendClientPaymentConfirmation, sendAdminPaymentAlert } from '../services/emailService.js';

const router = Router();

// ============================================================
// POST /api/sumup/webhook
// SumUp envoie l'id du checkout dans le payload.
// La sécurité est assurée en vérifiant le statut directement
// via l'API SumUp (on ne fait jamais confiance au payload seul).
// ============================================================
router.post('/webhook', express.json(), async (req, res) => {
  // Répondre immédiatement 200 pour éviter les retries SumUp
  res.json({ received: true });

  const { event_type, id: checkoutId } = req.body;

  if (event_type !== 'CHECKOUT_STATUS_CHANGED' || !checkoutId) {
    return;
  }

  try {
    // Vérification sécurisée : récupérer le checkout réel depuis l'API SumUp
    const checkout = await getCheckout(checkoutId);

    if (checkout.status !== 'PAID') {
      console.log(`ℹ️ Webhook SumUp ignoré (statut: ${checkout.status}) pour checkout ${checkoutId}`);
      return;
    }

    // Extraire l'order_id depuis la référence (format : "ORDER-{id}")
    const orderId = checkout.checkout_reference?.replace('ORDER-', '');
    if (!orderId) {
      console.error('❌ Impossible d\'extraire l\'order_id depuis checkout_reference:', checkout.checkout_reference);
      return;
    }

    const db = getDb();

    const now = new Date().toISOString().replace('T', ' ').split('.')[0];
    const deadline = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').split('.')[0];

    db.prepare(`
      UPDATE orders
      SET status = 'APPROVED', approved_at = ?, modification_deadline = ?, updated_at = datetime('now')
      WHERE sumup_checkout_id = ? AND id = ?
    `).run(now, deadline, checkoutId, orderId);

    db.prepare(`
      INSERT INTO audit_log (order_id, action, details, ip_address)
      VALUES (?, 'PAYMENT_RECEIVED', 'Paiement SumUp confirmé, réservation définitive.', 'SumUp Webhook')
    `).run(orderId);

    console.log(`✅ Paiement SumUp confirmé pour la commande #${orderId}`);

    // Récupérer l'order et les items pour les emails
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const items = db.prepare(`
      SELECT oi.*, e.name as equipment_name
      FROM order_items oi
      JOIN equipment e ON e.id = oi.equipment_id
      WHERE oi.order_id = ?
    `).all(orderId);

    // Envoyer les emails de confirmation (sans facture PDF, SumUp ne le fournit pas)
    sendClientPaymentConfirmation(order, items, null).catch(err =>
      console.error('Email confirmation (client):', err.message)
    );
    sendAdminPaymentAlert(order, items).catch(err =>
      console.error('Email alerte paiement (admin):', err.message)
    );

  } catch (err) {
    console.error('Erreur traitement webhook SumUp:', err.message);
  }
});

export default router;
