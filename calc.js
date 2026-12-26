/* Moteur de calcul : aucune dépendance, aucun accès à l'écran ni à Firebase.
   Une opération de paris = 2 matchs en 1N2, soit 9 combinaisons.
   Places 0 à 8 : une par combinaison. Places 9 et plus : joueurs ajoutés.
   Le champ c d'une place donne la combinaison réellement jouée si elle diffère (erreur, joueur ajouté) ; -1 = pari hors des 9 issues,
   gagné si w est vrai. */
export const L3 = ["1", "N", "2"];
export const r2 = n => Math.round((+n || 0) * 100) / 100;
export const num = v => parseFloat(String(v ?? "").replace(/[\s€]/g, "").replace(",", "."));
export const key = m => String(m || "").trim().toLowerCase();
export const ij = k => [Math.floor(k / 3), k % 3];
const pad = n => String(n).padStart(2, "0");
export const day = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); return day(new Date(y, m - 1, d + n)); };

/* ---------- opérations de paris ---------- */
export const odd = (op, c) => { const [i, j] = ij(c); return r2((+op.o1?.[i] || 0) * (+op.o2?.[j] || 0)); };
export const comb = c => c < 0 ? "autre pari" : ij(c).map(x => L3[x]).join(" et ");
export const slotsOf = op => [0, 1, 2, 3, 4, 5, 6, 7, 8, ...Object.keys(op.slots || {}).map(Number).filter(k => k > 8).sort((a, b) => a - b)].map(k => {
  const s = (op.slots || {})[k] || {}, c = s.c != null && s.c !== "" ? +s.c : k < 9 ? k : 0, [i, j] = ij(c);
  return { ...s, k, c, i, j, s: +s.s || 0, o: +s.o || (c < 0 ? 0 : odd(op, c)) };
});
export const slotAt = (op, k) => slotsOf(op).find(s => s.k === +k);
export const filled = op => slotsOf(op).filter(s => s.m && s.s > 0);
export const uncovered = op => { const L = new Set(filled(op).map(s => s.c)); return [0, 1, 2, 3, 4, 5, 6, 7, 8].filter(c => !L.has(c)); };
export const missing = op => uncovered(op).length;
/* Chaque joueur peut miser sur une autre plateforme que celle de l'opération, avec les conditions de celle-ci (op.off) */
export const platOf = (op, s) => s.p || op.p;
export const term = (op, s) => s.p && s.p !== op.p && op.off?.[s.p] || op;
export const platsOf = op => [...new Set([op.p, ...slotsOf(op).filter(s => s.m).map(s => platOf(op, s))])].filter(Boolean);
const isFb = (op, s) => term(op, s).bt === "freebet";
export const cost = (op, s) => isFb(op, s) ? 0 : s.s;

/* Ce que le compte d'un joueur reçoit si la combinaison r sort ("void" = opération annulée) */
export function payout(op, s, r) {
  const T = term(op, s), fbt = T.bt === "freebet";
  if (r === "void") return { cash: cost(op, s), fb: fbt ? s.s : 0 };
  const won = s.c < 0 ? !!s.w : s.c === r;
  const win = won ? (fbt ? s.s * (s.o - 1) : s.s * s.o) : 0;
  const ref = T.bt === "refund" && (!won || T.rw) ? Math.min(s.s * (T.rp ?? 100) / 100, T.rm || Infinity) : 0;
  return { cash: r2(win + (T.rc === "cash" ? ref : 0)), fb: r2(T.rc === "cash" ? 0 : ref) };
}
/* Bilan prévu pour la liste si la combinaison r sort, tous les paris étant placés */
export function scenario(op, r) {
  let cash = 0, fb = 0;
  for (const s of filled(op)) { const p = payout(op, s, r); cash += p.cash - cost(op, s); fb += p.fb; }
  return { cash: r2(cash), fb: r2(fb) };
}
export function forecast(op, conv = 0.65) {
  const O = [0, 1, 2, 3, 4, 5, 6, 7, 8], rows = O.map(k => { const x = scenario(op, k); return { ...x, est: r2(x.cash + x.fb * conv) }; });
  const w = O.map(k => odd(op, k) > 0 ? 1 / odd(op, k) : 0), W = w.reduce((a, b) => a + b, 0);
  const est = rows.map(x => x.est);
  return { rows, out: r2(filled(op).reduce((a, s) => a + cost(op, s), 0)), min: Math.min(...est), max: Math.max(...est),
    avg: W ? r2(rows.reduce((a, x, k) => a + x.est * w[k], 0) / W) : 0 };
}
/* Part du bilan qui dépend de la mise : mise × (cote - lambda), à égaliser entre les 9 combinaisons */
const lambda = (op, s, conv) => { const T = term(op, s); return T.bt === "freebet" ? 1 : T.bt === "refund" && !T.rw ? (T.rp ?? 100) / 100 * (T.rc === "cash" ? 1 : conv) : 0; };
/* Mises qui égalisent le bilan des 9 combinaisons, la plus haute valant max. À plusieurs sur une combinaison, la mise est partagée.
   Dès que des paris sont placés, leurs mises ne bougent plus et les autres s'alignent dessus. */
export function balanced(op, max, conv = 0.65) {
  const all = slotsOf(op), g = s => s.c < 0 ? 0 : Math.max(0, s.o - lambda(op, s, conv)), fix = s => s.m && s.pl && s.s > 0;
  const many = s => all.filter(x => x.c === s.c && x.m && !fix(x)).length || 1, done = k => all.filter(x => x.c === k && fix(x)).reduce((a, x) => a + x.s * g(x), 0);
  const D = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(done).filter(x => x > 0).sort((a, b) => a - b);
  if (D.length) { const K = D[Math.floor(D.length / 2)]; return all.map(s => fix(s) || !g(s) ? s.s : Math.round(Math.max(0, K - done(s.c)) / g(s) / many(s))); }
  const w = all.map(s => g(s) ? 1 / g(s) / many(s) : 0), M = Math.max(...w);
  return w.map(x => M ? Math.round(max * x / M) : 0);
}
export const resK = op => op.res === "void" ? "void" : Array.isArray(op.res) ? op.res[0] * 3 + op.res[1] : null;

/* Somme avancée : la mise, sauf si le joueur a finalement misé un autre montant (ava) */
export const sentOf = (op, s) => s.av ? s.ava ?? cost(op, s) : 0;
/* État réel d'une place. debt > 0 : le joueur doit à la liste ; debt < 0 : la liste doit au joueur. */
export function slotState(op, s) {
  const r = resK(op), c = cost(op, s), sent = sentOf(op, s), back = +s.bk || 0;
  if (r === null) return { debt: s.pl && sent < c ? r2(sent - c) : 0, held: sent, due: 0, net: 0, fb: 0 };
  if (!s.pl) return { debt: r2(sent - back), held: 0, due: sent, net: 0, fb: 0 };
  const p = payout(op, s, r);
  return { debt: r2(p.cash - back - (c - sent)), held: 0, due: r2(p.cash - (c - sent)), net: r2(p.cash - c), fb: p.fb };
}
export function opState(op, now = new Date()) {
  const f = filled(op), st = f.map(s => slotState(op, s)), r = resK(op);
  const net = r2(st.reduce((a, x) => a + x.net, 0));
  let stage;
  if (r !== null) stage = st.every(x => Math.abs(x.debt) < .005) ? "done" : "back";
  else if (op.dt && new Date(op.dt).getTime() + 2 * 36e5 < now.getTime()) stage = "result";
  else stage = !missing(op) && f.every(s => s.pl) ? "live" : "prep";
  return { stage, net, n: f.length, held: r2(st.reduce((a, x) => a + x.held, 0)), fb: r2(st.reduce((a, x) => a + x.fb, 0)) };
}

/* ---------- freebets : gagnés, ajoutés à la main, consommés du plus proche de l'expiration au plus loin ---------- */
export function freebets(entries, today = day()) {
  const g = [];
  for (const e of entries) {
    if (e.k === "fb") g.push({ m: e.m, p: e.p, v: +e.v || 0, exp: e.exp || "", id: e.id, manual: true });
    if (e.k === "op") for (const s of filled(e)) {
      const x = slotState(e, s);
      if (x.fb) g.push({ m: s.m, p: platOf(e, s), v: x.fb, exp: e.resd && +term(e, s).fx ? addDays(e.resd, +term(e, s).fx) : "", op: e.id });
    }
  }
  g.sort((a, b) => (a.exp || "9") < (b.exp || "9") ? -1 : 1);
  for (const e of entries) if (e.k === "op" && e.res !== "void") for (const s of filled(e)) {
    if (!isFb(e, s)) continue;
    if (resK(e) !== null && !s.pl) continue;
    let u = s.s;
    for (const x of g) if (u > 0 && key(x.m) === key(s.m) && x.p === platOf(e, s)) { const t = Math.min(u, x.v); x.v = r2(x.v - t); u = r2(u - t); }
  }
  return g.filter(x => x.v > 0).map(x => ({ ...x, late: !!x.exp && x.exp < today }));
}

/* ---------- parrainages bancaires ---------- */
export const STEPS = [["todo", "À ouvrir", "att"], ["open", "Compte ouvert", "att"], ["cond", "Conditions remplies", "val"], ["paid", "Prime versée", "val"], ["done", "Reversée à la liste", "recu"]];
export const stepOf = e => e.step || { att: "open", val: "cond", recu: "done" }[e.st] || "open";

/* ---------- virements de paris importés du relevé (k "adv"), tant qu'ils ne sont pas rattachés à un joueur ---------- */
export function loose(entries) {
  const used = new Set();
  for (const e of entries) if (e.k === "op") for (const s of filled(e)) { if (s.av && s.advId) used.add(s.advId); if (+s.bk && s.retId) used.add(s.retId); }
  return entries.filter(e => e.k === "adv" && !used.has(e.id)).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
}

/* ---------- caisse ---------- */
export function ledger(S) {
  const free = new Set(loose(S.entries).map(e => e.id)), out = [], add = (d, v, t, who, src) => { if (v) out.push({ d: d || "", v: r2(v), t, who: who || "", src }); };
  for (const e of S.entries) {
    if (e.k === "cfg") add(e.opend, +e.open, "Solde de départ", "", "open");
    else if (e.k === "mv") add(e.d, +e.v, e.n || "Mouvement", e.m, "mv");
    else if (e.k === "adv") { if (free.has(e.id)) add(e.d, +e.v, e.v < 0 ? "Virement paris à rattacher" : "Retour de paris à rattacher", e.to || e.m, "bet"); }
    else if (e.k === "debt") { if (e.ok) add(e.okd || e.d, +e.v, "Réglé : " + (e.n || "dette"), e.m, "debt"); }
    else if (e.k === "op") for (const s of filled(e)) {
      if (s.av) add(s.avd || e.d, -sentOf(e, s), "Avance " + platOf(e, s) + (s.to ? " pour " + s.m : ""), s.to || s.m, "bet");
      if (+s.bk) add(s.bkd || e.resd || e.d, +s.bk, "Retour " + platOf(e, s), s.m, "bet");
    }
    else if (!e.k && e.st === "recu") add(e.recd || e.d, +e.amt, e.c === "bank" ? "Parrainage " + (e.p || "") : e.p || String(e.c).replace(/^x:/, "").replace(/^bet$/, "Paris (ancienne saisie)"), e.m, "rev");
  }
  for (const p of S.purchases) {
    if (p.pay === "caisse") add(p.d, -p.amt, p.t + (p.n ? " : " + p.n : ""), p.m, "buy");
    else if (p.pay === "perso" && p.remb) add(p.rembd || p.d, -p.amt, "Remboursement : " + p.t, p.m, "buy");
  }
  return out.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
}
export const total = l => r2(l.reduce((a, x) => a + x.v, 0));

/* ---------- dettes : v > 0, la personne doit à la liste ---------- */
export function debts(S) {
  const L = [];
  for (const e of S.entries) {
    if (e.k === "op") for (const s of filled(e)) {
      const x = slotState(e, s).debt;
      if (Math.abs(x) >= .005) L.push({ m: s.m, v: x, t: (x > 0 ? "Retour à faire, " : "Mise avancée par le joueur, ") + platOf(e, s) + (s.to ? ", avance versée à " + s.to : ""), ref: { t: "slot", id: e.id, k: s.k } });
    }
    else if (e.k === "debt" && !e.ok) L.push({ m: e.m, v: +e.v, t: e.n || "Dette", ref: { t: "debt", id: e.id } });
    else if (!e.k && e.c === "bank" && stepOf(e) === "paid") L.push({ m: e.m, v: +e.amt, t: "Prime " + (e.p || "banque") + " à reverser", ref: { t: "bank", id: e.id } });
  }
  for (const p of S.purchases) if (p.pay === "perso" && !p.remb) L.push({ m: p.m, v: -p.amt, t: "Achat avancé : " + p.t, ref: { t: "buy", id: p.id } });
  const by = {};
  for (const l of L) { const o = by[key(l.m)] ||= { m: l.m, v: 0, lines: [] }; o.v = r2(o.v + l.v); o.lines.push(l); }
  return Object.values(by).sort((a, b) => b.v - a.v);
}

/* Nombre de groupes de n joueurs différents qu'on peut former avec les bonus restants (left = bonus restants par joueur) */
export function groupsLeft(left, n = 9) { let t = 0; while (left.reduce((a, x) => a + Math.min(x, t + 1), 0) >= n * (t + 1)) t++; return t; }
