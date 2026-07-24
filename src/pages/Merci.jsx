import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { CheckCircle, Home, Package, Loader2, XCircle, AlertTriangle } from 'lucide-react';
import { confirmPayment } from '../services/api';

/**
 * Page de remerciement affichée après un paiement SumUp réussi.
 * SumUp redirige vers /merci?order_id=XXX après validation du paiement.
 * 
 * Au chargement, on appelle le backend pour confirmer le paiement via l'API SumUp
 * (solution de secours si le webhook n'a pas pu atteindre localhost en dev).
 */
export default function Merci() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const orderId = searchParams.get('order_id');

  const [confirmStatus, setConfirmStatus] = useState('loading'); // 'loading' | 'confirmed' | 'pending' | 'error'
  const [countdown, setCountdown] = useState(12);

  // Confirmer le paiement côté serveur au chargement de la page
  useEffect(() => {
    if (!orderId) {
      setConfirmStatus('error');
      return;
    }

    async function verify() {
      try {
        const result = await confirmPayment(orderId);
        if (result.success && result.status === 'APPROVED') {
          setConfirmStatus('confirmed');
        } else {
          // Paiement non encore traité (ex: webhook en attente)
          setConfirmStatus('pending');
        }
      } catch (err) {
        console.error('Erreur confirmation paiement:', err);
        setConfirmStatus('error');
      }
    }

    verify();
  }, [orderId]);

  // Compte à rebours vers l'accueil (démarre quand le statut est résolu)
  useEffect(() => {
    if (confirmStatus === 'loading') return;

    const timer = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          navigate('/');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [confirmStatus, navigate]);

  // ─── Écran de chargement ─────────────────────────────────────
  if (confirmStatus === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center">
          <div className="relative w-24 h-24 mx-auto mb-6">
            <div className="absolute inset-0 rounded-full border-4 border-white/10" />
            <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-emerald-400 animate-spin" />
            <div className="absolute inset-0 flex items-center justify-center">
              <CheckCircle className="w-10 h-10 text-white/20" />
            </div>
          </div>
          <p className="text-white/60 text-base font-medium">Vérification du paiement en cours…</p>
          <p className="text-white/30 text-sm mt-2">Connexion à SumUp pour confirmer la transaction</p>
        </div>
      </div>
    );
  }

  // ─── Paiement en attente (non encore reçu) ────────────────────
  if (confirmStatus === 'pending') {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 py-16">
        <div className="max-w-lg w-full text-center">
          <div className="w-24 h-24 mx-auto mb-6 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
            <AlertTriangle className="w-12 h-12 text-amber-400" />
          </div>
          <h1 className="text-3xl font-display text-white mb-3">Paiement en cours de traitement</h1>
          <p className="text-white/50 mb-6">
            Votre paiement a été effectué mais la confirmation est encore en cours. Vous recevrez un email de confirmation dès que le paiement sera validé.
          </p>
          {orderId && (
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-500/10 border border-amber-500/20 mb-8">
              <span className="text-amber-400 text-sm font-semibold">Commande #{orderId}</span>
            </div>
          )}
          <button
            onClick={() => navigate('/')}
            className="flex items-center justify-center gap-2 px-6 py-3 bg-white/5 border border-white/10 rounded-xl text-white/70 hover:bg-white/10 transition-colors mx-auto"
          >
            <Home className="w-4 h-4" />
            Retour à l'accueil
          </button>
        </div>
      </div>
    );
  }

  // ─── Erreur ──────────────────────────────────────────────────
  if (confirmStatus === 'error') {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 py-16">
        <div className="max-w-lg w-full text-center">
          <div className="w-24 h-24 mx-auto mb-6 rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center">
            <XCircle className="w-12 h-12 text-red-400" />
          </div>
          <h1 className="text-3xl font-display text-white mb-3">Impossible de vérifier le paiement</h1>
          <p className="text-white/50 mb-6">
            Si vous avez bien effectué le paiement, vous recevrez un email de confirmation. Contactez-nous si le problème persiste.
          </p>
          <button
            onClick={() => navigate('/')}
            className="flex items-center justify-center gap-2 px-6 py-3 bg-white/5 border border-white/10 rounded-xl text-white/70 hover:bg-white/10 transition-colors mx-auto"
          >
            <Home className="w-4 h-4" />
            Retour à l'accueil
          </button>
        </div>
      </div>
    );
  }

  // ─── Paiement confirmé ✅ ─────────────────────────────────────
  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-16">
      <div className="max-w-lg w-full">

        {/* Animation de succès */}
        <div className="text-center mb-10">
          <div className="relative w-28 h-28 mx-auto mb-6">
            {/* Cercles de pulsation */}
            <div className="absolute inset-0 rounded-full bg-emerald-500/10 animate-ping" />
            <div className="absolute inset-2 rounded-full bg-emerald-500/20 animate-ping" style={{ animationDelay: '0.2s' }} />
            <div className="relative w-28 h-28 rounded-full bg-gradient-to-br from-emerald-500 to-green-400 flex items-center justify-center shadow-2xl shadow-emerald-500/40">
              <CheckCircle className="w-14 h-14 text-white" strokeWidth={1.5} />
            </div>
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 mb-5">
            <span className="text-emerald-400 text-xs font-bold uppercase tracking-widest">Paiement confirmé ✓</span>
          </div>

          <h1 className="text-4xl md:text-5xl font-display text-white mb-3 leading-tight">
            Merci <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-green-300">beaucoup !</span>
          </h1>
          <p className="text-white/60 text-lg leading-relaxed">
            Votre paiement a bien été reçu et votre réservation est désormais <strong className="text-white">100% confirmée</strong>.
          </p>
        </div>

        {/* Card principale */}
        <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl overflow-hidden mb-6">

          {/* Ligne de progression verte */}
          <div className="h-1 bg-gradient-to-r from-emerald-500 to-green-400" />

          <div className="p-6 space-y-4">

            {/* Numéro de commande */}
            {orderId && (
              <div className="flex items-center justify-between bg-black/20 rounded-xl px-4 py-3">
                <span className="text-white/40 text-xs uppercase tracking-wider font-semibold">Commande</span>
                <span className="text-emerald-400 font-bold text-sm">#{orderId}</span>
              </div>
            )}

            {/* Email de confirmation */}
            <div className="flex items-start gap-3 p-3 bg-emerald-500/5 border border-emerald-500/20 rounded-xl">
              <CheckCircle className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <p className="text-white/70 text-sm leading-relaxed">
                Un <strong className="text-white">email de confirmation</strong> vous a été envoyé. Nous vous recontacterons prochainement pour les détails logistiques.
              </p>
            </div>

            {/* Étapes suivantes */}
            <div className="space-y-3 pt-2">
              <p className="text-white/30 text-xs uppercase tracking-wider font-semibold">Prochaines étapes</p>

              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded-full bg-emerald-500/20 flex items-center justify-center shrink-0">
                  <span className="text-emerald-400 text-xs font-bold">1</span>
                </div>
                <p className="text-white/60 text-sm">Notre équipe prépare votre matériel</p>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded-full bg-white/5 flex items-center justify-center shrink-0">
                  <span className="text-white/30 text-xs font-bold">2</span>
                </div>
                <p className="text-white/40 text-sm">Nous vous contactons pour convenir du retrait</p>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded-full bg-white/5 flex items-center justify-center shrink-0">
                  <span className="text-white/30 text-xs font-bold">3</span>
                </div>
                <p className="text-white/40 text-sm">Profitez de votre événement ! 🎉</p>
              </div>
            </div>
          </div>
        </div>

        {/* Boutons de navigation */}
        <div className="flex gap-3">
          <button
            onClick={() => navigate('/')}
            className="flex-1 flex items-center justify-center gap-2 px-5 py-3.5 bg-gradient-to-r from-emerald-500 to-green-500 text-white font-bold rounded-xl hover:shadow-lg hover:shadow-emerald-500/25 transition-all"
          >
            <Home className="w-4 h-4" />
            Retour à l'accueil
          </button>
          <button
            onClick={() => navigate('/location')}
            className="flex items-center justify-center gap-2 px-5 py-3.5 bg-white/5 border border-white/10 text-white/70 font-semibold rounded-xl hover:bg-white/10 transition-colors"
          >
            <Package className="w-4 h-4" />
            Location
          </button>
        </div>

        {/* Compte à rebours */}
        <p className="text-center text-white/20 text-xs mt-6 flex items-center justify-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin" />
          Redirection automatique vers l'accueil dans {countdown}s
        </p>

      </div>
    </div>
  );
}
