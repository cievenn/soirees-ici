import SumUp from '@sumup/sdk';
import dotenv from 'dotenv';
dotenv.config();

const sumup = new SumUp({
  apiKey: process.env.SUMUP_API_KEY,
});

/**
 * Génère un lien de paiement SumUp Hosted Checkout pour une commande.
 * Inclut les lignes de location (prix × quantité × durée) et la caution si applicable.
 *
 * @param {object} order - La commande (avec total_rental_cents, total_deposit_cents)
 * @param {Array}  items - Les items (avec price_cents, caution_cents, quantity)
 * @param {number} rentalDays - Nombre de jours de location
 * @returns {Promise<{url: string, checkoutId: string}>}
 */
export async function createCheckoutSession(order, items, rentalDays) {
  // Calcul du montant total en euros (SumUp travaille en unités monétaires, pas en centimes)
  const rentalTotal = items.reduce((acc, item) => {
    const unitCents = (item.unit_price_cents || item.price_cents || 0) * rentalDays;
    return acc + unitCents * item.quantity;
  }, 0);

  const depositTotal = order.total_deposit_cents || 0;
  const totalEuros = (rentalTotal + depositTotal) / 100;

  // Description lisible pour le reçu SumUp
  const description = items
    .map(item => `${item.equipment_name} ×${item.quantity} (${rentalDays}j)`)
    .join(', ');

  // Identification du marchand : merchant_code (prioritaire) ou pay_to_email
  const merchantIdentifier = process.env.SUMUP_MERCHANT_CODE
    ? { merchant_code: process.env.SUMUP_MERCHANT_CODE }
    : { pay_to_email: process.env.SUMUP_PAY_TO_EMAIL };

  const checkout = await sumup.checkouts.create({
    amount: totalEuros,
    currency: 'EUR',
    checkout_reference: `ORDER-${order.id}`,
    ...merchantIdentifier,
    description: description || `Commande #${order.id} – Soirées Ici`,
    // ⚠️ IMPORTANT : c'est CE paramètre (racine, pas dans hosted_checkout) qui indique
    // à SumUp où envoyer la notification serveur-à-serveur (webhook) dès que le statut
    // du checkout change. Sans lui, SumUp n'a aucune adresse à appeler et le webhook
    // /api/sumup/webhook ne reçoit jamais rien, même si le paiement est bien effectué.
    // Doc : https://developer.sumup.com/online-payments/webhooks
    return_url: `${process.env.BACKEND_URL}/api/sumup/webhook`,
    hosted_checkout: {
      enabled: true,
      // Celui-ci ne fait QUE rediriger le navigateur du client après paiement,
      // pour l'affichage. Il ne déclenche aucune confirmation côté serveur.
      redirect_url: `${process.env.FRONTEND_URL}/merci?order_id=${order.id}`,
    },
  });

  return {
    url: checkout.hosted_checkout_url,
    checkoutId: checkout.id,
  };
}

/**
 * Récupère un checkout SumUp par son ID pour vérification (webhook).
 * @param {string} checkoutId
 * @returns {Promise<object>} Le checkout SumUp
 */
export async function getCheckout(checkoutId) {
  return await sumup.checkouts.get(checkoutId);
}

export default sumup;