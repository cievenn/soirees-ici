import { Router } from 'express';
import express from 'express';
import { getCheckout } from '../services/sumupService.js';
import { getDb } from '../db/database.js';
import { sendClientPaymentConfirmation, sendAdminPaymentAlert } from '../services/emailService.js';

const router = Router();

// ============================================================
// Logique partagée : confirmer un paiement SumUp
// Utilisée à la fois par le webhook et la route de confirmation.
// Retourne true si la commande a été mise à jour, false sinon.
// ============================================================
async function confirmSumUpPayment(checkoutId, sourceLabel = 'SumUp') {
  // Vérification sécurisée : récupérer le checkout réel depuis l'API SumUp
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

  // Vérifier si la commande est déjà approuvée (idempotence)
  const existingOrder = db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
  if (existingOrder?.status === 'APPROVED') {
    console.log(`ℹ️ Commande #${orderId} déjà approuvée — mise à jour ignorée`);
    return { confirmed: true, orderId, alreadyConfirmed: true };
  }

  const now = new Date().toISOString().replace('T', ' ').split('.')[0];
  const deadline = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').split('.')[0];

  db.prepare(`
    UPDATE orders
    SET status = 'APPROVED', approved_at = ?, modification_deadline = ?, updated_at = datetime('now')
    WHERE sumup_checkout_id = ? AND id = ?
  `).run(now, deadline, checkoutId, orderId);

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
    await confirmSumUpPayment(checkoutId, 'SumUp Webhook');
  } catch (err) {
    console.error('Erreur traitement webhook SumUp:', err.message);
  }
});

// ============================================================
// GET /api/sumup/confirm/:orderId
// Appelé par le frontend depuis la page /merci après redirection.
// Vérifie le statut du checkout SumUp et met à jour la commande.
// Sécurité : on récupère le checkoutId depuis la BDD (pas du client).
// ============================================================
router.get('/confirm/:orderId', async (req, res) => {
  const { orderId } = req.params;

  if (!orderId || isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'order_id invalide.' });
  }

  try {
    const db = getDb();

    // Récupérer le checkoutId depuis la BDD (jamais depuis le client)
    const order = db.prepare('SELECT id, status, sumup_checkout_id FROM orders WHERE id = ?').get(parseInt(orderId, 10));

    if (!order) {
      return res.status(404).json({ error: 'Commande introuvable.' });
    }

    // Si déjà approuvée, retourner directement le statut
    if (order.status === 'APPROVED') {
      return res.json({ success: true, status: 'APPROVED', alreadyConfirmed: true });
    }

    if (!order.sumup_checkout_id) {
      return res.status(400).json({ error: 'Aucun checkout SumUp associé à cette commande.' });
    }

    const result = await confirmSumUpPayment(order.sumup_checkout_id, 'Frontend /merci');

    if (result.confirmed) {
      return res.json({ success: true, status: 'APPROVED' });
    } else {
      return res.json({ success: false, status: result.status || 'PENDING' });
    }

  } catch (err) {
    console.error('Erreur confirmation paiement SumUp:', err.message);
    return res.status(500).json({ error: 'Erreur lors de la vérification du paiement.' });
  }
});

export default router;
