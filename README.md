# TamisVigie – prévention des accidents

Application mobile installable (PWA) de prévention des accidents, adaptée à chaque secteur d'activité : alerte SOS, déclarations avec photo,
QR codes des équipements, check-lists permis, droit d'arrêt de travail (STOP, 6 étapes),
formation « Droit d'arrêt de travail » avec quiz, registre des risques.

- Application en ligne : https://mangonte72-dotcom.github.io/vigie/
- Secteurs d'activité (Réglages > Secteur d'activité) : Pétrochimie / chimie, BTP / chantiers, Logistique / entrepôt, Industrie / production, Bureaux / commerce / services. Le secteur adapte les dangers, les check-lists de permis, les consignes d'urgence, le vocabulaire et les exemples de démonstration. Les exemples se masquent dans Réglages une fois les vraies données saisies.
- Données : Supabase (projet `vigie-superbase1`), connexion par e-mail + mot de passe (mot de passe créé dans Réglages > Mot de passe), code par e-mail en secours ; comptes validés par le service HSE.
- `docs-supabase.sql` : script de création de la base (déjà appliqué).

## Alertes WhatsApp (Kapso)

Chaque SOS (et, en option, chaque nouvelle déclaration) part aussi sur WhatsApp, depuis le numéro TamisVigie connecté à [Kapso](https://kapso.ai). L'envoi est fait par la fonction serveur `sos-push`.

1. **Kapso > Connected numbers > Connect new number** : connecter le numéro WhatsApp (option « WhatsApp Business App » pour garder l'appli WhatsApp Business sur le téléphone).
2. **Kapso > Templates** : créer le modèle `tamisvigie_alerte`, catégorie **Utility**, langue **French (fr)**, paramètres **nommés**, texte :
   `Alerte TamisVigie : {{alerte}}. Détail : {{detail}}. Ouvrez TamisVigie pour agir.`
   Exemples : `alerte` = `🚨 SOS : Incendie`, `detail` = `Unité de distillation · déclenché par Paul Martin`. Attendre l'approbation de Meta.
3. **Kapso > Integrations > API keys** : créer une clé API. Noter aussi l'identifiant du numéro (Phone number ID).
4. **Supabase > Edge Functions > Secrets** : ajouter `KAPSO_API_KEY` et `KAPSO_PHONE_NUMBER_ID` (facultatif : `KAPSO_TEMPLATE`, `KAPSO_TEMPLATE_LANG`).
5. **TamisVigie > Réglages du site > Alertes WhatsApp** : saisir les numéros à prévenir, enregistrer, puis « Message d'essai ».

TamisVigie est une application de Tamis AI. « Tamiser les risques avant l’accident. »

Dernière publication : 2026-11-03

## Licence

© 2026 Moise Mayend – Tamis AI Solutions. Tous droits réservés. Le code est consultable, mais toute copie, réutilisation ou utilisation commerciale est interdite sans accord écrit. Voir [LICENSE](LICENSE).
