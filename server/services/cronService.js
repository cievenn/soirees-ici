import cron from 'node-cron';
import { getDb } from '../db/database.js';
import { sendAdminReturnAlert } from './emailService.js';
import { confirmSumUpPayment } from './paymentConfirmationService.js';

/**
 * Initialise les cron jobs.
 * - Toutes les heures : retours en retard + paiements expirés (24h dépassées).
 * - Toutes les 2 minutes : filet de sécurité pour les paiements SumUp en attente.
 *   Le webhook SumUp (voir routes/sumup.js) est le canal principal et quasi
 *   instantané, mais ce cron garantit qu'une commande ne reste jamais bloquée
 *   en "Paiement attendu" si un webhook a été manqué (redémarrage serveur,
 *   coupure réseau ponctuelle, etc.) — sans dépendre du client atterrissant
 *   sur /merci.
 */
export function initCronJobs() {
  // Toutes les heures à la minute 0
  cron.schedule('0 * * * *', async () => {
    console.log('⏰ Cron: Vérification des retours en attente et paiements expirés...');
    await checkOverdueReturns();
    await checkExpiredPayments();
  });

  // Toutes les 2 minutes : filet de sécurité paiements SumUp
  cron.schedule('*/2 * * * *', async () => {
    await checkPendingSumUpPayments();
  });

  console.log('⏰ Cron jobs initialisés (retours/paiements expirés: toutes les heures, filet de sécurité paiements SumUp: toutes les 2 min)');
}

/**
 * Filet de sécurité : reconfirme auprès de l'API SumUp toute commande
 * restée en AWAITING_PAYMENT avec un checkout associé. Idempotent —
 * ne fait rien si le paiement n'est pas encore PAID, et ignore les
 * commandes déjà passées à APPROVED entre-temps (par le webhook).
 */
async function checkPendingSumUpPayments() {
  try {
    const db = getDb();

    const pendingOrders = db.prepare(`
      SELECT id, sumup_checkout_id
      FROM orders
      WHERE status = 'AWAITING_PAYMENT' AND sumup_checkout_id IS NOT NULL
    `).all();

    if (pendingOrders.length === 0) return;

    console.log(`⏰ Cron: vérification de secours de ${pendingOrders.length} paiement(s) SumUp en attente...`);

    for (const order of pendingOrders) {
      try {
        await confirmSumUpPayment(order.sumup_checkout_id, 'Cron de secours');
      } catch (err) {
        console.error(`❌ Erreur vérification paiement SumUp #${order.id}:`, err.message);
      }
    }
  } catch (error) {
    console.error('❌ Erreur cron checkPendingSumUpPayments:', error.message);
  }
}

/**
 * Vérifie les commandes AWAITING_PAYMENT dont le délai de 24h est dépassé.
 * Passe en REJECTED — la disponibilité est recalculée automatiquement
 * car les requêtes de stock excluent les commandes REJECTED.
 */
async function checkExpiredPayments() {
  try {
    const db = getDb();

    const expiredOrders = db.prepare(`
      SELECT id 
      FROM orders 
      WHERE status = 'AWAITING_PAYMENT' 
        AND payment_deadline < datetime('now')
    `).all();

    if (expiredOrders.length === 0) return;

    console.log(`⏰ Cron: ${expiredOrders.length} paiement(s) expiré(s) à annuler`);

    const cancelTransaction = db.transaction(() => {
      for (const order of expiredOrders) {
        // Plus besoin de releaseStock() — la disponibilité est dynamique !
        // Le passage en REJECTED suffit : les requêtes de chevauchement
        // n'incluent que les statuts AWAITING_PAYMENT, APPROVED, ACTIVE.

        db.prepare(`
          UPDATE orders 
          SET status = 'REJECTED', updated_at = datetime('now')
          WHERE id = ?
        `).run(order.id);

        db.prepare(`
          INSERT INTO audit_log (order_id, action, details, ip_address)
          VALUES (?, 'PAYMENT_EXPIRED', 'Annulation automatique (délai de 24h dépassé). Stock libéré automatiquement.', 'System')
        `).run(order.id);
        
        console.log(`✅ Paiement expiré pour #${order.id} : commande rejetée, disponibilité recalculée.`);
      }
    });

    cancelTransaction();

  } catch (error) {
    console.error('❌ Erreur cron checkExpiredPayments:', error.message);
  }
}

/**
 * Vérifie les commandes ACTIVE dont la date de retour est dépassée de 24h+.
 * Envoie un email d'alerte aux administrateurs.
 * Ne modifie JAMAIS le stock ou le statut automatiquement.
 */
async function checkOverdueReturns() {
  try {
    const db = getDb();

    // Commandes ACTIVE dont end_date + 24h < maintenant
    // Et qui n'ont pas encore reçu d'alerte (on utilise un flag dans audit_log)
    const overdueOrders = db.prepare(`
      SELECT o.*
      FROM orders o
      WHERE o.status = 'ACTIVE'
        AND datetime(o.end_date, '+1 day') < datetime('now')
        AND o.id NOT IN (
          SELECT DISTINCT order_id FROM audit_log
          WHERE action = 'RETURN_ALERT_SENT'
          AND order_id IS NOT NULL
        )
    `).all();

    if (overdueOrders.length === 0) {
      console.log('⏰ Cron: Aucun retour en attente');
      return;
    }

    console.log(`⏰ Cron: ${overdueOrders.length} commande(s) en attente de retour`);

    for (const order of overdueOrders) {
      const items = db.prepare(`
        SELECT oi.*, e.name as equipment_name
        FROM order_items oi
        JOIN equipment e ON e.id = oi.equipment_id
        WHERE oi.order_id = ?
      `).all(order.id);

      try {
        await sendAdminReturnAlert(order, items);

        // Log l'envoi de l'alerte pour ne pas la renvoyer
        db.prepare(`
          INSERT INTO audit_log (order_id, action, details)
          VALUES (?, 'RETURN_ALERT_SENT', ?)
        `).run(order.id, `Alerte retour envoyée — date fin prévue: ${order.end_date}`);

        console.log(`📧 Alerte retour envoyée pour la commande #${order.id}`);
      } catch (emailErr) {
        console.error(`❌ Erreur envoi alerte retour commande #${order.id}:`, emailErr.message);
      }
    }
  } catch (error) {
    console.error('❌ Erreur cron checkOverdueReturns:', error.message);
  }
}