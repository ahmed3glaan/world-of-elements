// خادم «عالم العناصر»: يستلم حفظ اللاعب، يتحقّق منه، ثمّ يكتبه هو في قاعدة البيانات.
// اللاعب لا يكتب في القاعدة مباشرةً أبدًا؛ فلا يصل إلى لوحة الأبطال إلّا تقدّمٌ معقول.
const functions = require('@google-cloud/functions-framework');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
initializeApp();
const db = getFirestore();

const ORIGINS = ['https://woegame.web.app', 'https://ahmed3glaan.github.io'];
const UDOM = '@players.world-of-elements.game';
const LIM = {
  maxLv: 1000,          // أعلى مستوى ممكن
  goldMax: 50000000,    // أعلى ذهب ممكن
  firstLv: 400,         // أوّل حفظ لحساب جديد (التجربة تبدأ من ٣٠٠)
  firstGold: 5000000,
  lvPerHour: 15,        // أقصى ارتفاع في المستوى خلال ساعة لعب
  goldPerHour: 1500000, // أقصى زيادة في الذهب خلال ساعة لعب
  maxGapHours: 2,       // الغياب الطويل لا يُحتسب أكثر من ساعتين
  minGapMs: 15000,      // حفظ واحد كلّ ١٥ ثانية على الأكثر
};

functions.http('saveGame', async (req, res) => {
  const origin = req.get('origin') || '';
  if (ORIGINS.includes(origin)) { res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin'); }
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST' || !ORIGINS.includes(origin)) return res.status(403).json({ e: 'origin' });

  let user;
  try {
    const tok = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    user = await getAuth().verifyIdToken(tok);
  } catch (e) { return res.status(401).json({ e: 'auth' }); }

  const raw = req.body && req.body.data;
  if (typeof raw !== 'string' || raw.length > 800000) return res.status(400).json({ e: 'size' });
  let s; try { s = JSON.parse(raw); } catch (e) { return res.status(400).json({ e: 'json' }); }
  const p = s && s.p;
  if (!p || typeof p !== 'object') return res.status(400).json({ e: 'shape' });

  const uid = user.uid;
  const lvl = Math.floor(Number(p.lvl));
  const gold = Math.floor(Number(p.gold));
  const name = String(p.name || '?').slice(0, 24) || '?';
  const el = String(p.el || '').slice(0, 12);
  const t = Math.floor(Number(s.t)) || Date.now();
  const now = Date.now();

  const saveRef = db.doc('saves/' + uid), flagRef = db.doc('flags/' + uid), boardRef = db.doc('players/' + uid);
  const [prev, flag] = await Promise.all([saveRef.get(), flagRef.get()]);

  let reason = null;
  if (!(lvl >= 1 && lvl <= LIM.maxLv)) reason = 'lvl-range';
  else if (!(gold >= 0 && gold <= LIM.goldMax)) reason = 'gold-range';
  else if (prev.exists) {
    const d = prev.data();
    const last = d.at && d.at.toMillis ? d.at.toMillis() : 0;
    if (now - last < LIM.minGapMs) return res.status(429).json({ e: 'fast' });
    const hrs = Math.min(LIM.maxGapHours, (now - last) / 3600000) + 0.05;
    if (lvl > (d.lvl || 1) + Math.ceil(2 + hrs * LIM.lvPerHour)) reason = 'lvl-jump';
    else if (gold > (d.gold || 0) + 50000 + hrs * LIM.goldPerHour) reason = 'gold-jump';
  } else if (lvl > LIM.firstLv || gold > LIM.firstGold) reason = 'first-save';

  const flagged = flag.exists || !!reason;
  await saveRef.set({ data: raw, lvl, gold, name, t, at: FieldValue.serverTimestamp() });
  if (reason && !flag.exists) await flagRef.set({ reason, lvl, gold, at: FieldValue.serverTimestamp() });

  if (flagged) { await boardRef.delete().catch(() => {}); }
  else {
    const email = user.email || '';
    await boardRef.set({ name, user: email.endsWith(UDOM) ? email.slice(0, -UDOM.length).slice(0, 40) : '', lvl, el, at: FieldValue.serverTimestamp() });
  }
  return res.json({ ok: true, flagged });
});
