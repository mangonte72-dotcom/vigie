// Vigie – notifications sur les téléphones (Web Push), même application fermée, et sur WhatsApp (Kapso).
// Appelée par la base :
//   - déclencheur sos_push : à chaque SOS créé, pris en charge ou clôturé → tous les comptes actifs ;
//   - déclencheur incident_push : à chaque nouvelle déclaration d'événement → les comptes HSE.
// Déploiement : Supabase > Edge Functions, nom « sos-push », vérification JWT désactivée
// (l'appel est authentifié par le secret partagé x-vigie-hook).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const TYPES: Record<string, string> = { blesse: 'Personne blessée', feu: 'Incendie', gaz: 'Fuite de gaz', malaise: 'Malaise', autre: 'Autre danger' };
const INC_TYPES: Record<string, string> = {
  atex: 'Incendie / ATEX', h2s: 'Gaz toxique (H₂S)', cmr: 'Produit CMR', confine: 'Espace confiné', pression: 'Pression / vapeur',
  elec: 'Électrique', hauteur: 'Travaux en hauteur', coact: 'Coactivité', citerne: 'Citernes / engins', chaleur: 'Chaleur', chute: 'Chute / manutention'
};
const NIV: Record<string, string> = { '1': 'Presque-accident', '2': 'Accident sans arrêt', '3': 'Accident avec arrêt', '4': 'Accident grave', '5': 'Accident mortel' };

// ---- WhatsApp via Kapso -------------------------------------------------
// Secrets à créer dans Supabase > Edge Functions > Secrets :
//   KAPSO_API_KEY          clé API du projet Kapso (Integrations > API keys)
//   KAPSO_PHONE_NUMBER_ID  identifiant du numéro WhatsApp connecté dans Kapso
//   KAPSO_TEMPLATE         (facultatif) modèle approuvé par Meta, par défaut « tamisvigie_alerte »
//   KAPSO_TEMPLATE_LANG    (facultatif) langue du modèle, par défaut « fr »
// Destinataires : Réglages du site > Alertes WhatsApp (numéros enregistrés dans config/site).
const KAPSO_KEY = Deno.env.get('KAPSO_API_KEY') || '';
const KAPSO_PHONE = Deno.env.get('KAPSO_PHONE_NUMBER_ID') || '';
const KAPSO_TEMPLATE = Deno.env.get('KAPSO_TEMPLATE') || 'tamisvigie_alerte';
const KAPSO_LANG = Deno.env.get('KAPSO_TEMPLATE_LANG') || 'fr';
const KAPSO_URL = 'https://api.kapso.ai/meta/whatsapp/v24.0';

// « 06 12 34 56 78 » ou « +33 6 12… » → « 33612345678 »
function waNumber(raw: string): string {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '33' + d.slice(1);
  return d.length >= 8 && d.length <= 15 ? d : '';
}
// Meta refuse les retours à la ligne, tabulations et longues suites d'espaces dans les variables.
const waParam = (t: string) => String(t || '').replace(/[\n\r\t]+/g, ' · ').replace(/ {2,}/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 900) || '-';

async function waPost(payload: unknown) {
  const r = await fetch(`${KAPSO_URL}/${KAPSO_PHONE}/messages`, {
    method: 'POST',
    headers: { 'X-API-Key': KAPSO_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!r.ok) throw new Error(`Kapso ${r.status} : ${(await r.text()).slice(0, 300)}`);
}

// Modèle approuvé d'abord (obligatoire hors fenêtre de 24 h) ; sinon message texte
// (numéro Sandbox de Kapso, ou destinataire qui a écrit au numéro dans les dernières 24 h).
async function waSend(to: string, alerte: string, detail: string) {
  try {
    await waPost({
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name: KAPSO_TEMPLATE, language: { code: KAPSO_LANG },
        components: [{ type: 'body', parameters: [
          { type: 'text', parameter_name: 'alerte', text: waParam(alerte) },
          { type: 'text', parameter_name: 'detail', text: waParam(detail) }
        ] }]
      }
    });
  } catch (tplErr) {
    try {
      await waPost({ messaging_product: 'whatsapp', to, type: 'text', text: { body: `*TamisVigie – ${waParam(alerte)}*\n${waParam(detail)}.\nOuvrez TamisVigie pour agir : https://mangonte72-dotcom.github.io/vigie/` } });
    } catch (txtErr) {
      throw new Error(`${(tplErr as Error).message} | texte : ${(txtErr as Error).message}`);
    }
  }
}

async function waRecipients(): Promise<{ numbers: string[]; incidents: boolean }> {
  const { data } = await sb.from('docs').select('data').eq('collection', 'config').eq('id', 'site').maybeSingle();
  const c = data?.data || {};
  const list: string[] = Array.isArray(c.waNumbers) ? c.waNumbers : String(c.waNumbers || '').split(/[,;\n]/);
  return { numbers: [...new Set(list.map(waNumber).filter(Boolean))], incidents: c.waIncidents !== false };
}

async function waBroadcast(numbers: string[], alerte: string, detail: string) {
  if (!KAPSO_KEY || !KAPSO_PHONE || !numbers.length) return { wa: 0, waErrors: [] as string[], waReady: !!(KAPSO_KEY && KAPSO_PHONE) };
  const errors: string[] = []; let sent = 0;
  await Promise.all(numbers.map(async n => {
    try { await waSend(n, alerte, detail); sent++; } catch (e) { errors.push(`${n} : ${(e as Error).message}`); }
  }));
  if (errors.length) console.error('WhatsApp', errors);
  return { wa: sent, waErrors: errors, waReady: true };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (o: unknown) => Response.json(o, { headers: CORS });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return new Response('Méthode non autorisée', { status: 405 });

  // Message d'essai demandé depuis Réglages (compte HSE connecté, jeton de session vérifié ici)
  const reqBody = await req.clone().json().catch(() => ({}));
  if (reqBody.kind === 'wa-test') {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = token ? await sb.auth.getUser(token) : { data: null };
    const { data: me } = u?.user ? await sb.from('profiles').select('nom,active,role').eq('id', u.user.id).maybeSingle() : { data: null };
    if (!me || !me.active || me.role !== 'hse') return reply({ ok: false, reason: 'Réservé au service HSE.' });
    if (!KAPSO_KEY || !KAPSO_PHONE) return reply({ ok: false, reason: 'Kapso n’est pas encore relié : secrets KAPSO_API_KEY et KAPSO_PHONE_NUMBER_ID absents dans Supabase.' });
    const { numbers } = await waRecipients();
    if (!numbers.length) return reply({ ok: false, reason: 'Aucun numéro WhatsApp enregistré dans les réglages.' });
    const r = await waBroadcast(numbers, '✅ Message d’essai', `Envoyé par ${me.nom || 'le service HSE'}. Les alertes WhatsApp fonctionnent`);
    return reply({ ok: r.wa > 0, ...r, targets: numbers.length });
  }

  const { data: cfg, error } = await sb.rpc('push_config_get');
  if (error || !cfg) return new Response('Configuration absente', { status: 500 });
  if (!cfg.hook_secret || req.headers.get('x-vigie-hook') !== cfg.hook_secret) return new Response('Accès refusé', { status: 401 });

  // Clés de notification : créées une seule fois, au premier appel
  let pub: string = cfg.vapid_public, priv: string = cfg.vapid_private;
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    await sb.rpc('push_set_vapid', { p_public: k.publicKey, p_private: k.privateKey });
    const { data: again } = await sb.rpc('push_config_get');
    pub = again.vapid_public; priv = again.vapid_private;
  }
  const { id, kind, collection } = await req.json().catch(() => ({}));
  if (kind === 'init' || !id) return Response.json({ ok: true, ready: !!pub });
  webpush.setVapidDetails('https://mangonte72-dotcom.github.io/vigie/', pub, priv);

  const col = collection === 'incidents' ? 'incidents' : 'sos';
  const { data: row } = await sb.from('docs').select('data').eq('collection', col).eq('id', id).maybeSingle();
  if (!row) return Response.json({ ok: false, reason: 'introuvable' });
  const s = row.data;
  const { data: people } = await sb.from('profiles').select('id,nom,active,role');
  const name = (u: string) => (people || []).find(p => p.id === u)?.nom || 'un collègue';

  let title: string, body: string, actor: string, url: string, tag: string, urgent = false;
  let allowed: Set<string>;
  if (col === 'incidents') {
    // Nouvelle déclaration → service HSE uniquement
    if (kind !== 'new') return Response.json({ ok: true, skipped: kind });
    const niv = String(s.niv ?? '1');
    const where = s.lieu || 'lieu non précisé';
    title = `📋 Déclaration : ${INC_TYPES[s.type] || 'Événement'} · ${NIV[niv] || 'Événement'}`;
    body = `${where} · déclaré par ${name(s.by)}${s.photoDoc || s.photoId ? ' · 📷 photo jointe' : ''}. Touchez pour ouvrir.`;
    actor = s.by; urgent = Number(niv) >= 3; tag = 'inc-' + id; url = './index.html#inc=' + encodeURIComponent(id);
    allowed = new Set((people || []).filter(p => p.active && p.role === 'hse').map(p => p.id));
  } else {
    const where = s.equipName || s.lieu || 'position non précisée', label = TYPES[s.type] || 'Alerte';
    if (kind === 'new') { title = `🚨 SOS : ${label}`; body = `${where} · déclenché par ${name(s.by)}. Ouvrez TamisVigie.`; actor = s.by; urgent = true; }
    else if (kind === 'prise') { title = `SOS pris en charge : ${label}`; body = `${name(s.takenBy)} s’en occupe · ${where}`; actor = s.takenBy; }
    else if (kind === 'close') { title = `SOS clôturé : ${label}`; body = `Clôturé par ${name(s.closedBy)} · ${where}`; actor = s.closedBy; }
    else return Response.json({ ok: true, skipped: kind });
    tag = 'sos-' + id; url = './index.html#accueil';
    allowed = new Set((people || []).filter(p => p.active).map(p => p.id));
  }

  const { data: subs } = await sb.from('push_subscriptions').select('endpoint,user_id,p256dh,auth');
  const targets = (subs || []).filter(x => allowed.has(x.user_id) && x.user_id !== actor);
  const payload = JSON.stringify({ title, body, tag, urgent, url });
  let sent = 0, removed = 0;
  await Promise.all(targets.map(async x => {
    try {
      await webpush.sendNotification({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }, payload, { TTL: 3600, urgency: urgent ? 'high' : 'normal' });
      sent++;
    } catch (e) {
      // Téléphone désinscrit ou application désinstallée : on le retire
      if (e?.statusCode === 404 || e?.statusCode === 410) { await sb.from('push_subscriptions').delete().eq('endpoint', x.endpoint); removed++; }
    }
  }));

  // Même alerte sur WhatsApp (Kapso) : SOS toujours ; déclarations si l'option est cochée
  const rec = await waRecipients();
  const wa = col === 'sos' || rec.incidents
    ? await waBroadcast(rec.numbers, title, body.replace(/ ?(Touchez pour ouvrir|Ouvrez TamisVigie)\.$/, ''))
    : { wa: 0, waErrors: [] as string[], waReady: true };
  return Response.json({ ok: true, collection: col, targets: targets.length, sent, removed, ...wa });
});
