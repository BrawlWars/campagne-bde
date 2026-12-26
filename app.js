import * as C from "./calc.js";
import { firebaseStore, demoStore, SHARED, TEAM } from "./store.js";

/* Google Sheets (facultatif) : URL du script (se termine par /exec) et mot de passe choisi dans le script. */
const SHEET = { url: "", token: "" };
const DEF = {
  banks: ["Boursorama", "Hello bank!", "Fortuneo", "BforBank", "Revolut", "BNP"],
  platforms: ["Winamax", "Betclic", "Unibet", "PokerStars", "ZEbet", "PMU", "Parions Sport"],
  buyTypes: ["Alcool", "Cigarettes (Paquet)", "Snus", "Autre"],
  categories: ["Ventes", "Événements", "Sponsoring et dons"]
};
const DEMO = document.documentElement.hasAttribute("data-demo");

/* ---------- outils ---------- */
const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = n => (Math.abs(+n || 0) < .005 ? 0 : +n).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const sg = n => `<span class="v ${n > .004 ? "pos" : n < -.004 ? "neg" : ""}">${n > .004 ? "+" : ""}${eur(n)}</span>`;
const fd = d => { if (!d) return ""; const [y, m, j] = d.slice(0, 10).split("-"); return `${j}/${m}` + (y != new Date().getFullYear() ? "/" + y : ""); };
const fdt = d => d ? `${fd(d)} à ${d.slice(11, 16).replace(":", "h")}` : "date à fixer";
const uniq = a => { const s = new Set(); return a.filter(x => x && !s.has(C.key(x)) && s.add(C.key(x))); };
const tag = (t, c = "") => `<span class="tag ${c}">${esc(t)}</span>`;
const opt = (l, v, ph) => (ph != null ? `<option value="">${esc(ph)}</option>` : "") + l.map(x => { const [k, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(k)}"${String(k) === String(v ?? "") ? " selected" : ""}>${esc(t)}</option>`; }).join("");

/* ---------- état ---------- */
const S = { entries: [], members: [], banks: [], platforms: [], categories: [], purchases: [], buyTypes: [] };
let store, subs = [], page = "pilotage", sub = "", openOp = null, ed = null, imp = null, me = "";
const cfg = () => S.entries.find(e => e.id === "cfg") || {};
const conv = () => (cfg().conv ?? 65) / 100;
const ops = () => S.entries.filter(e => e.k === "op").sort((a, b) => (b.dt || b.d) < (a.dt || a.d) ? -1 : 1);
const revs = () => S.entries.filter(e => !e.k), banks = () => revs().filter(e => e.c === "bank");
const names = k => uniq([...DEF[k], ...S[k].map(x => x.name)]);
const cats = () => uniq([...names("categories"), ...revs().filter(e => /^x:/.test(e.c)).map(e => e.c.slice(2))]);
const catName = c => c === "bank" ? "Parrainages bancaires" : c === "bet" ? "Paris sportifs" : String(c || "Autre").replace(/^x:/, "");
const people = () => uniq([...S.members.map(m => m.name), ...S.entries.map(e => e.k && e.k !== "debt" && e.k !== "mv" ? "" : e.m), ...S.purchases.map(p => p.m)]).sort((a, b) => a.localeCompare(b, "fr"));
const players = () => S.members.map(m => m.name).sort((a, b) => a.localeCompare(b, "fr"));
const member = n => S.members.find(m => C.key(m.name) === C.key(n));
const bonusUsed = (n, p, skip) => S.entries.some(e => e.k === "op" && e.id !== skip && e.res !== "void" && C.filled(e).some(s => C.key(s.m) === C.key(n) && C.platOf(e, s) === p && C.term(e, s).bt === "refund"));
/* Statut du compte d'un joueur sur une plateforme */
const ACC = [["", "Non renseigné"], ["can", "Peut s'inscrire"], ["open", "Inscrit, à vérifier"], ["ok", "Compte vérifié"], ["used", "Déjà inscrit"], ["no", "Impossible"]];
const accOf = (n, p) => member(n)?.acc?.[p] || "";
const free = (n, p, skip) => ["can", "open", "ok"].includes(accOf(n, p)) && !bonusUsed(n, p, skip);
const offerOf = p => { for (const o of ops()) { const T = o.p === p ? o : o.off?.[p]; if (T?.bt === "refund") return { bt: "refund", rc: T.rc, rw: !!T.rw, rp: T.rp, rm: T.rm, fx: T.fx }; } return { bt: "refund", rc: p === "Winamax" ? "cash" : "fb", rw: false, rp: 100, rm: 100, fx: 7 }; };
/* Plateforme à proposer pour un joueur : la principale si son bonus y est libre, sinon une autre où il l'est */
const bestP = n => !n || !ed.p || ed.bt !== "refund" || free(n, ed.p, ed.id) ? "" : names("platforms").filter(p => p !== ed.p && free(n, p, ed.id)).sort((a, b) => (accOf(n, b) === "ok") - (accOf(n, a) === "ok"))[0] || "";
const plats = o => C.platsOf(o).join(", ");
const STAGE = { prep: ["À placer", "warn"], live: ["En jeu", "ac"], result: ["Résultat à saisir", "bad"], back: ["Retours à récupérer", "warn"], done: ["Clôturée", "ok"] };
const BT = { none: "Sans bonus", refund: "Pari remboursé", freebet: "Mise en freebet" };

/* ---------- écriture ---------- */
const fail = e => { const p = $("#state"); p.className = "err"; p.textContent = e.code === "permission-denied" ? "Accès refusé : ce compte n'est pas autorisé dans les règles Firestore." : "Erreur : " + (e.code || e.message); toast("Modification non enregistrée"); };
const run = p => Promise.resolve(p).catch(fail);
const stamp = o => ({ d: C.day(), ...o, ts: Date.now(), by: me });
const add = (c, d) => run(store.add(c, stamp(d)).then(id => { sheet(c, { id, ...stamp(d) }); return id; }));
const patch = (c, id, d) => run(store.patch(c, id, d).then(() => { const o = S[c].find(x => x.id === id); if (o) sheet(c, { ...o, ...d }); }));
function del(c, id) {
  const { id: _, ...old } = S[c].find(x => x.id === id) || {};
  run(store.del(c, id).then(() => { push({ action: "delete", id }); toast("Supprimé", () => run(store.put(c, id, old))); }));
}
function push(o) { if (SHEET.url && !store.demo) fetch(SHEET.url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ token: SHEET.token, ...o }) }).catch(() => { }); }
const row = e => ({ id: e.id, m: e.m || "", cat: catName(e.c), amt: +e.amt || 0, st: { recu: "Reçu", val: "Validé" }[e.st] || "En attente", d: e.d || "" });
const sheet = (c, e) => { if (c === "entries" && !e.k) push({ action: "upsert", row: row(e) }); };
/* Modifie une opération et tient à jour amt/st, lus par Google Sheets */
function patchOp(op, d) {
  const n = structuredClone(op);
  for (const k in d) { const p = k.split("."), l = p.pop(); let t = n; for (const x of p) t = t[x] ||= {}; t[l] = d[k]; }
  const s = C.opState(n), x = { ...d, amt: s.net, st: s.stage === "done" ? "recu" : s.stage === "back" ? "val" : "att" };
  return run(store.patch("entries", op.id, x).then(() => push({ action: "upsert", row: row({ ...n, ...x }) })));
}
let tt;
function toast(t, undo) {
  const e = $("#toast"); clearTimeout(tt); e.innerHTML = `<span>${esc(t)}</span>` + (undo ? "<button>Annuler</button>" : ""); e.hidden = false;
  if (undo) $("button", e).onclick = () => { e.hidden = true; undo(); };
  tt = setTimeout(() => e.hidden = true, undo ? 8000 : 3500);
}
async function copy(t) { try { await navigator.clipboard.writeText(t); toast("Copié"); } catch { dlg(`<h2>Copie ce texte</h2><textarea rows="12">${esc(t)}</textarea>`); $("#dlg textarea").select(); } }

/* ---------- fenêtres de saisie ---------- */
function dlg(html, foot = `<button class="b" data-a="close">Fermer</button>`) { const d = $("#dlg"); d.innerHTML = html + `<div class="ft">${foot}</div>`; if (!d.open) d.showModal(); return d; }
function form(title, fields, save, remove) {
  const d = dlg(`<h2>${esc(title)}</h2><form class="f" id="ff">` + fields.map(f => f.type === "check"
    ? `<label class="ch"><input type="checkbox" name="${f.id}"${f.v ? " checked" : ""}>${esc(f.l)}</label>`
    : `<label>${esc(f.l)}${f.opts ? `<select name="${f.id}">${opt(f.opts, f.v, f.ph)}</select>` : f.type === "area" ? `<textarea name="${f.id}" rows="7" placeholder="${esc(f.ph)}">${esc(f.v)}</textarea>`
      : `<input name="${f.id}" type="${f.type === "num" ? "text" : f.type || "text"}"${f.type === "num" ? ' inputmode="decimal"' : ""} value="${esc(f.type === "num" && f.v != null ? String(f.v).replace(".", ",") : f.v)}" placeholder="${esc(f.ph)}" autocomplete="off"${f.list ? ` list="l-${f.id}"` : ""}>`}${f.list ? `<datalist id="l-${f.id}">${opt(f.list)}</datalist>` : ""}${f.h ? `<small>${esc(f.h)}</small>` : ""}</label>`).join("") + `<p class="neg" id="fe"></p></form>`,
    (remove ? `<button class="b del" id="fd">Supprimer</button>` : "") + `<button class="b" data-a="close">Annuler</button><button class="b pri" form="ff">Enregistrer</button>`);
  if (remove) $("#fd").onclick = () => { d.close(); remove(); };
  $("#ff").onsubmit = ev => {
    ev.preventDefault(); const o = {}, F = ev.target.elements;
    for (const f of fields) {
      const e = F[f.id]; o[f.id] = f.type === "check" ? e.checked : f.type === "num" ? (e.value.trim() ? C.r2(C.num(e.value)) : null) : e.value.trim();
      if (f.type === "num" && e.value.trim() && isNaN(C.num(e.value))) return bad(e, f.l + " : ce n'est pas un nombre.");
      if (f.req && (o[f.id] === "" || o[f.id] == null)) return bad(e, "À remplir : " + f.l.toLowerCase() + ".");
    }
    const r = save(o); if (typeof r === "string") return $("#fe").textContent = r; d.close();
  };
  const bad = (e, t) => { $("#fe").textContent = t; e.focus(); };
}
const who = (v, l = "Prénom") => ({ id: "m", l, v, list: people(), req: 1 });

function fRev(e = {}) {
  form(e.id ? "Modifier le revenu" : "Nouveau revenu", [{ id: "c", l: "Catégorie", opts: [...cats().map(c => ["x:" + c, c]), ["bet", "Paris (hors opération)"]], v: e.c, ph: "Choisir…", req: 1 }, { id: "amt", l: "Montant (€)", type: "num", v: e.amt, req: 1 }, who(e.m, "Qui s'en occupe"),
  { id: "st", l: "Statut", opts: [["att", "En attente"], ["val", "Confirmé, pas encore reçu"], ["recu", "Reçu en caisse"]], v: e.st || "recu" }, { id: "d", l: "Date", type: "date", v: e.d || C.day() }, { id: "n", l: "Note", v: e.n }],
    o => { if (o.st === "recu") o.recd = e.st === "recu" ? e.recd || o.d : e.id ? C.day() : o.d; e.id ? patch("entries", e.id, o) : add("entries", { p: "", ...o }); }, e.id && (() => del("entries", e.id)));
}
function fBank(e = {}) {
  form(e.id ? "Parrainage" : "Nouveau parrainage", [who(e.m, "Filleul (ouvre le compte)"), { id: "sp", l: "Parrain", v: e.sp, list: people() }, { id: "p", l: "Banque", opts: names("banks"), v: e.p, ph: "Choisir…", req: 1 }, { id: "amt", l: "Prime attendue pour la liste (€)", type: "num", v: e.amt, req: 1 },
  { id: "step", l: "Étape", opts: C.STEPS, v: e.id ? C.stepOf(e) : "todo" }, { id: "dl", l: "Date limite des conditions", type: "date", v: e.dl }, { id: "n", l: "Conditions, note", v: e.n, ph: "Ex. : dépôt de 300 €, un paiement carte" }],
    o => { o.st = C.STEPS.find(s => s[0] === o.step)[2]; if (o.st === "recu" && e.st !== "recu") o.recd = C.day(); e.id ? patch("entries", e.id, o) : add("entries", { c: "bank", ...o }); }, e.id && (() => del("entries", e.id)));
}
const buyT = x => uniq([...names("buyTypes"), ...Object.keys(cfg().bud || {}), ...S.purchases.map(p => p.t), x]);
function fBuy(p = {}) {
  const f = [who(p.m, "Qui a payé"), { id: "t", l: "Type d'achat", opts: buyT(p.t), v: p.t, ph: "Choisir…", req: 1 }, { id: "n", l: "Détail", v: p.n }, { id: "q", l: "Quantité", type: "num", v: p.q ?? 1 }, { id: "amt", l: "Coût total (€)", type: "num", v: p.amt, req: 1 }, { id: "d", l: "Date", type: "date", v: p.d || C.day() }];
  f.push({ id: "pay", l: "Payé avec", opts: [["perso", "Son argent, à rembourser"], ["caisse", "L'argent de la caisse"]], v: p.pay, ph: "Choisir…", req: 1 });
  form(p.id ? "Modifier l'achat" : "Nouvel achat", f, o => { o.q = o.q || 1; p.id ? patch("purchases", p.id, o) : add("purchases", { remb: false, ...o }); }, p.id && (() => del("purchases", p.id)));
}
function fMv(e = {}) {
  form(e.id ? "Modifier le mouvement" : "Mouvement de caisse", [{ id: "s", l: "Sens", opts: [["1", "Entrée"], ["-1", "Sortie"]], v: e.v < 0 ? "-1" : "1" }, { id: "v", l: "Montant (€)", type: "num", v: e.v == null ? null : Math.abs(e.v), req: 1 }, { id: "n", l: "Motif", v: e.n, req: 1 }, { ...who(e.m), req: 0 }, { id: "d", l: "Date", type: "date", v: e.d || C.day() }],
    ({ s, ...o }) => { o.v = Math.abs(o.v) * s; e.id ? patch("entries", e.id, o) : add("entries", { k: "mv", ...o }); }, e.id && (() => del("entries", e.id)));
}
function fDebt(e = {}) {
  form("Dette", [who(e.m), { id: "s", l: "Sens", opts: [["1", "Doit de l'argent à la liste"], ["-1", "La liste lui doit de l'argent"]], v: e.v < 0 ? "-1" : "1" }, { id: "v", l: "Montant (€)", type: "num", v: e.v == null ? null : Math.abs(e.v), req: 1 }, { id: "n", l: "Motif", v: e.n, ph: "Ex. : cotisation", req: 1 }],
    ({ s, ...o }) => { o.v = Math.abs(o.v) * s; e.id ? patch("entries", e.id, o) : add("entries", { k: "debt", ...o }); }, e.id && (() => del("entries", e.id)));
}
function fFb() { form("Ajouter un freebet", [{ id: "m", l: "Joueur", opts: players(), ph: "Choisir…", req: 1 }, { id: "p", l: "Plateforme", opts: names("platforms"), ph: "Choisir…", req: 1 }, { id: "v", l: "Montant (€)", type: "num", req: 1 }, { id: "exp", l: "Expire le", type: "date" }], o => add("entries", { k: "fb", ...o })); }
function fGrp(g = {}) {
  const A = players(); if (!A.length) return toast("Ajoute d'abord des membres dans Équipe");
  const d = dlg(`<h2>${g.id ? "Modifier le groupe" : "Nouveau groupe"}</h2><div class="f"><label>Nom<input id="gn" value="${esc(g.n || "Groupe " + String.fromCharCode(65 + S.entries.filter(e => e.k === "grp").length))}"></label><p class="mut" id="gc"></p>${A.map(n => `<label class="ch"><input type="checkbox" value="${esc(n)}"${(g.ms || []).some(x => C.key(x) === C.key(n)) ? " checked" : ""}>${esc(n)}</label>`).join("")}</div>`,
    (g.id ? `<button class="b del" id="gd">Supprimer</button>` : "") + `<button class="b" data-a="close">Annuler</button><button class="b pri" id="gs">Enregistrer</button>`);
  const ms = () => $$("input:checked", d).map(x => x.value), up = () => { $("#gc").textContent = `${ms().length} joueur(s)${ms().length < 9 ? ", il en faut au moins 9 pour tout couvrir" : ms().length > 9 ? `, dont ${ms().length - 9} en renfort` : ""}`; $("#gs").disabled = !ms().length; };
  $$("input[type=checkbox]", d).forEach(x => x.onchange = up); up();
  if (g.id) $("#gd").onclick = () => { d.close(); del("entries", g.id); };
  $("#gs").onclick = () => { const o = { n: $("#gn").value.trim() || "Groupe", ms: ms() }; g.id ? patch("entries", g.id, o) : add("entries", { k: "grp", ...o }); d.close(); };
}
function fCfg() {
  const c = cfg(), T = uniq([...names("buyTypes"), ...Object.keys(c.bud || {})]);
  form("Réglages de la caisse", [{ id: "open", l: "Solde de départ (€)", type: "num", v: c.open, h: "Ce qu'il y avait en caisse avant la première saisie." }, { id: "opend", l: "Date du solde de départ", type: "date", v: c.opend || C.day() }, { id: "goal", l: "Objectif de revenus (€)", type: "num", v: c.goal }, { id: "conv", l: "Valeur estimée d'un freebet (%)", type: "num", v: c.conv ?? 65, h: "Sert uniquement aux estimations. Un freebet rapporte moins que son montant." },
  ...T.map((t, i) => ({ id: "b" + i, l: "Budget " + t + " (€)", type: "num", v: c.bud?.[t] }))],
    o => { const bud = {}; T.forEach((t, i) => { if (o["b" + i]) bud[t] = o["b" + i]; }); const { by, ts, id, ...old } = c; run(store.put("entries", "cfg", { ...old, k: "cfg", ts: 1, by: me, open: o.open || 0, opend: o.opend, goal: o.goal || 0, conv: o.conv ?? 65, bud })); });
}
/* Collage depuis Excel */
const IMP = { acc: ["Plateformes par joueur", "tableau avec sa ligne de titres, croix = pas encore inscrit"], members: ["Membres", "Prénom"], rev: ["Revenus", "Date, Prénom, Catégorie, Montant, Note"], buy: ["Achats", "Date, Qui a payé, Type, Quantité, Montant, Note"], bank: ["Parrainages", "Date, Filleul, Parrain, Banque, Prime"] };
/* Comptes : [{ name, acc: { plateforme: "can" | "used" } }]. Les comptes déjà vérifiés ne sont pas écrasés. */
const flat = x => C.key(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const platName = h => names("platforms").find(p => flat(p) === flat(h) || flat(h).startsWith(flat(p)) || flat(p).startsWith(flat(h))) || h.trim();
function accPreview(R) {
  const taken = new Set(), find = n => { const T = flat(n).split(" "), F = S.members.filter(m => !taken.has(m.id)), x = F.filter(m => flat(m.name) === flat(n)), y = x.length ? x : F.filter(m => flat(m.name).split(" ").every(w => T.includes(w))); if (y.length === 1 && (x.length || R.filter(q => flat(y[0].name).split(" ").every(w => flat(q.name).split(" ").includes(w))).length === 1)) { taken.add(y[0].id); return y[0]; } };
  const L = R.map(q => ({ ...q, name: q.name.trim() })).sort((a, b) => S.members.some(m => flat(m.name) === flat(b.name)) - S.members.some(m => flat(m.name) === flat(a.name))).map(q => ({ ...q, m: find(q.name) }));
  const nw = L.filter(l => !l.m), ot = S.members.filter(m => !taken.has(m.id));
  dlg(`<h2>Plateformes de ${L.length} joueurs</h2><p>${L.length - nw.length} reconnu(s) dans l'équipe, ${nw.length} à ajouter.</p>${nw.length ? `<p class="note">À ajouter : ${esc(nw.map(l => l.name).join(", "))}</p>` : ""}${ot.length && nw.length ? `<p class="note warn">Dans l'équipe mais pas dans le fichier : ${esc(ot.map(m => m.name).join(", "))}. Si c'est la même personne avec un autre nom, corrige-le d'abord dans Équipe.</p>` : ""}`,
    `<button class="b" data-a="close">Annuler</button><button class="b pri" id="ap">Enregistrer</button>`);
  $("#ap").onclick = async () => {
    $("#ap").disabled = true; try {
      const newP = uniq(L.flatMap(l => Object.keys(l.acc))).filter(p => !names("platforms").some(x => C.key(x) === C.key(p))); for (const name of newP) await store.add("platforms", { name });
      await Promise.all(L.map(l => { const o = {}; for (const [p, v] of Object.entries(l.acc)) if (!["ok", "open"].includes(l.m?.acc?.[p])) o[p] = v; return l.m ? store.merge("members", l.m.id, { acc: o }) : store.add("members", { name: l.name, acc: o }); }));
      $("#dlg").close(); page = "paris"; sub = "comptes"; openOp = null; render(true); toast(`Plateformes de ${L.length} joueurs enregistrées`);
    } catch (e) { $("#dlg").close(); fail(e); }
  };
}
function fImport(def) {
  form("Coller depuis Excel", [{ id: "t", l: "Quoi", opts: Object.entries(IMP).map(([k, v]) => [k, `${v[0]} : ${v[1]}`]), v: def || "rev" }, { id: "x", l: "Lignes copiées", type: "area", ph: "Copie les cellules dans Excel, puis colle ici", req: 1, h: "Garde l'ordre des colonnes indiqué. Une ligne de titres est ignorée." }, { id: "ok", type: "check", l: "Les revenus et parrainages sont déjà reçus en caisse" }], o => {
    const dt = s => { const m = String(s || "").match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/); return m ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : /^\d{4}-\d\d-\d\d$/.test(s) ? s : ""; };
    if (o.t === "acc") {
      const [H, ...Q] = o.x.split(/\r?\n/).filter(l => l.trim()).map(l => l.split("\t")), hp = (H || []).slice(1).map(h => h.trim() && platName(h));
      if (!hp.some(p => names("platforms").includes(p)) || !Q.length) return "Copie tout le tableau, avec la ligne des plateformes et la colonne des noms.";
      const R = Q.filter(r => r[0].trim()).map(r => ({ name: r[0], acc: Object.fromEntries(hp.map((p, i) => [p, (r[i + 1] || "").trim() ? "can" : "used"]).filter(x => x[0])) })); setTimeout(() => accPreview(R)); return;
    }
    const R = o.x.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(/\t|;/).map(c => c.trim())), out = [], ko = [];
    R.forEach((c, i) => {
      let r;
      if (o.t === "members") { if (!(i === 0 && /^(pr[ée]nom|nom)/i.test(c[0])) && !member(c[0]) && !out.some(x => C.key(x[1].name) === C.key(c[0]))) out.push(["members", { name: c[0], acc: {} }]); return; }
      const d = dt(c[0]), st = o.ok ? "recu" : "att";
      if (o.t === "rev") r = { c: "x:" + (c[2] || "Autre"), m: c[1], p: "", amt: C.num(c[3]), n: c[4] || "", d, st };
      if (o.t === "bank") r = { c: "bank", m: c[1], sp: c[2] || "", p: c[3], amt: C.num(c[4]), d, st, step: o.ok ? "done" : "open" };
      if (o.t === "buy") r = { m: c[1], t: c[2] || "Autre", q: C.num(c[3]) || 1, amt: C.num(c[4]), n: c[5] || "", d };
      if (!d || !r.m || isNaN(r.amt)) { if (i || d) ko.push(i + 1); return; }
      if (o.ok && r.st) r.recd = d; out.push([o.t === "buy" ? "purchases" : "entries", r]);
    });
    if (ko.length) return "Lignes illisibles : " + ko.slice(0, 8).join(", ") + ". Vérifie la date (jj/mm/aaaa) et le montant. Rien n'a été importé.";
    if (!out.length) return "Aucune nouvelle ligne trouvée.";
    run(Promise.all(out.map(([c, x], i) => store.add(c, c === "members" ? x : { ...x, ts: Date.now() + i, by: me })))); toast(out.length + " ligne(s) importée(s)");
  });
}
/* Relevé : fichier « historique » exporté de Sumeria (.csv) ou fichier préparé (.json) */
const KIND = { rev: "Revenu", bank: "Parrainage reçu", buy: "Achat", adv: "Virement de paris", mv: "Mouvement neutre", skip: "Ne pas compter" };
function parseCsv(t) {
  const R = [[]]; let q = false, c = ""; for (let i = 0; i < t.length; i++) { const x = t[i]; if (q) { if (x === '"') t[i + 1] === '"' ? (c += x, i++) : q = false; else c += x; } else if (x === '"') q = true; else if (x === ",") { R.at(-1).push(c); c = ""; } else if (x === "\n") { R.at(-1).push(c.replace(/\r$/, "")); c = ""; R.push([]); } else c += x; }
  R.at(-1).push(c); return R;
}
function guess(l) {
  const t = l.t.toLowerCase(), neg = l.v < 0, p = (l.t.match(/^vir(?:ement)?\.? de (?:m\.? |mme )?(.+)/i) || [])[1] || "", f = p && S.members.find(m => p.toLowerCase().split(/\s+/).includes(C.key(m.name)));
  const o = { m: f ? f.name : p.toLowerCase().replace(/(^|[\s-])\S/g, x => x.toUpperCase()), n: l.t }, bk = names("banks").find(b => t.includes(b.toLowerCase().slice(0, 6)));
  if (/paris sportif/.test(t)) return { ...o, kind: "adv" };
  if (!neg && (bk || /parrainage/.test(t))) return { ...o, kind: "bank", x: bk || "", flag: bk ? "" : "Quelle banque ?" };
  if (/rembours/.test(t)) return { ...o, kind: "mv", flag: "Remboursement de quoi ?" };
  return neg ? { ...o, kind: "buy", x: "", flag: "Quel type d'achat ?" } : /vente/.test(t) ? { ...o, kind: "rev", x: "Ventes" } : { ...o, kind: "rev", x: "", flag: "À classer" };
}
const lid = l => { let h = 5381; for (const x of l.d + l.t + l.v) h = (h * 33 ^ x.charCodeAt(0)) >>> 0; return "imp" + l.d.replace(/\D/g, "").slice(0, 14) + h.toString(36); };
async function readFile(file) {
  let o; const t = (await file.text()).replace(/^\ufeff/, "");
  try {
    if (/\.json$/i.test(file.name)) { o = JSON.parse(t); if (Array.isArray(o.members)) return accPreview(o.members.map(m => ({ name: String(m.name), acc: Object.fromEntries(Object.entries(m.acc).map(([p, v]) => [platName(p), v === "can" ? "can" : "used"])) }))); }
    else { const R = parseCsv(t), h = R.findIndex(r => /^date de l'op/i.test(r[0]) && /^montant/i.test(r[2] || "")); if (h < 0) return toast(/Solde du compte/.test(t) ? "C'est un relevé mensuel : exporte plutôt l'historique du compte" : "Fichier non reconnu"); o = { lines: R.slice(h + 1).filter(r => r[2] && !isNaN(+r[2])).map(r => ({ d: r[0], t: r[1], v: +r[2] })) }; }
    if (!Array.isArray(o.lines) || o.lines.some(l => isNaN(new Date(l.d)) || typeof l.t !== "string" || typeof l.v !== "number")) throw 0;
  } catch { return toast("Fichier illisible"); }
  const seen = new Set([...S.entries, ...S.purchases].map(e => e.id)), old = [...S.entries.filter(e => !e.k && e.st === "recu" && !/^imp/.test(e.id)).map(e => [+e.amt, e.recd || e.d]), ...S.purchases.filter(p => !/^imp/.test(p.id) && p.pay !== "perso").map(p => [-p.amt, p.d])];
  const L = o.lines.map(l => ({ m: "", n: "", x: "", flag: "", ...(l.kind ? {} : guess(l)), ...l, id: lid(l), day: C.day(new Date(l.d)) })), N = L.filter(l => !seen.has(l.id));
  for (const l of N) { const i = old.findIndex(([v, d]) => Math.abs(v - l.v) < .005 && Math.abs(new Date(d) - new Date(l.day)) <= 7 * 864e5); if (i >= 0 && l.kind !== "skip") { old.splice(i, 1); l.kind = "skip"; l.flag = "Déjà saisi dans l'appli"; } }
  if (!N.length && !o.cfg) return toast("Tout est déjà importé");
  imp = { L: N.sort((a, b) => a.d < b.d ? 1 : -1), target: o.target ?? "", cfg: o.cfg, known: L.length - N.length }; page = "equipe"; ed = null; render(true); scrollTo(0, 0);
}
const xOpts = l => l.kind === "rev" ? cats() : l.kind === "bank" ? names("banks") : l.kind === "buy" ? uniq([...buyT(), ...Object.keys(imp.cfg?.bud || {}), ...imp.L.filter(y => y.kind === "buy").map(y => y.x)]) : null;
const xSel = l => { const o = xOpts(l); return o ? `<select data-i="x:${l.id}" aria-label="Détail">${opt(uniq([...o, ...imp.L.filter(y => y.kind === l.kind).map(y => y.x)]), l.x, "À choisir…")}</select>` : `<span></span>`; };
function importer() {
  const row = l => `<div class="ir"><span><b>${esc(l.t)}</b><small>${fd(l.day)}${l.flag ? ` ${tag(l.flag, "warn")}` : ""}</small></span>${sg(l.v)}<select data-i="kind:${l.id}" aria-label="Type">${opt(Object.entries(KIND), l.kind)}</select><span id="x${l.id}">${xSel(l)}</span><input data-i="m:${l.id}" aria-label="Personne" placeholder="Personne" value="${esc(l.m)}"></div>`;
  const F = imp.L.filter(l => l.flag), G = Object.entries(KIND).map(([k, t]) => [t, imp.L.filter(l => !l.flag && l.kind === k)]).filter(g => g[1].length);
  return `<button class="link" data-a="impx">Annuler</button>` + hd("Contrôler l'import", btn("impok", `Importer ${imp.L.length} ligne(s)`, "pri")) + `<p>Rien n'est enregistré avant « Importer ».${imp.known ? ` ${imp.known} ligne(s) déjà importée(s) sont laissées de côté.` : ""}${imp.cfg ? " Le budget prévisionnel sera aussi enregistré." : ""}</p>
    <div class="fs"><label>Solde affiché dans Sumeria (€)<input id="it" inputmode="decimal" value="${esc(String(imp.target).replace(".", ","))}"></label></div><div class="sum" id="is"></div><div id="iw"></div>` +
    (F.length ? sec(`À vérifier (${F.length})`, F.map(row).join("")) : "") + G.map(([t, L]) => `<details><summary>${t} (${L.length}) ${sg(L.reduce((a, l) => a + l.v, 0))}</summary>${L.map(row).join("")}</details>`).join("");
}
/* Lignes « Virement de paris » qui correspondent à une avance ou un retour déjà coché à la main (même montant, à 7 jours près) */
function already() {
  const near = (a, b) => Math.abs(new Date(a) - new Date(b)) <= 7 * 864e5, used = new Set(), out = [];
  for (const l of imp.L.filter(l => l.kind === "adv")) for (const o of ops()) {
    const s = C.filled(o).find(s => !used.has(o.id + s.k + (l.v < 0)) && (l.v < 0 ? s.av && !s.advId && Math.abs(C.sentOf(o, s) + l.v) < .005 && near(s.avd || o.d, l.day) : +s.bk && !s.retId && Math.abs(s.bk - l.v) < .005 && near(s.bkd || o.d, l.day)));
    if (s) { used.add(o.id + s.k + (l.v < 0)); out.push({ l, o, d: l.v < 0 ? { [`slots.${s.k}.advId`]: l.id, [`slots.${s.k}.avd`]: l.day } : { [`slots.${s.k}.retId`]: l.id, [`slots.${s.k}.bkd`]: l.day } }); break; }
  }
  return out;
}
function calcImp() {
  const open = imp.cfg ? (imp.cfg.open || 0) - (+cfg().open || 0) : 0, on = imp.L.filter(l => l.kind !== "skip"), after = C.r2(C.total(C.ledger(S)) + open + on.reduce((a, l) => a + l.v, 0) - already().reduce((a, x) => a + x.l.v, 0)), T = C.num($("#it").value), gap = isNaN(T) ? null : C.r2(T - after);
  $("#is").innerHTML = `<div><small>Caisse après import</small><b>${eur(after)}</b></div>${gap === null ? "" : `<div><small>Écart avec Sumeria</small><b>${sg(gap)}</b></div>`}`; imp.fix = null;
  let w = gap === null ? `<p class="note">Entre le solde affiché dans Sumeria pour vérifier que rien ne manque.</p>` : Math.abs(gap) < .005 ? `<p class="note" style="color:var(--ok);font-weight:600">La caisse correspond au centime près.</p>` : "";
  if (gap && !w) {
    const D = on.filter(l => Math.sign(l.v) === -Math.sign(gap)), eq = v => Math.abs(v + gap) < .005; let hit = D.filter(l => eq(l.v)).slice(0, 1);
    if (!hit.length) for (let i = 0; i < D.length && !hit.length; i++) for (let j = i + 1; j < D.length; j++) if (eq(D[i].v + D[j].v)) { hit = [D[i], D[j]]; break; }
    imp.fix = hit; w = `<div class="note warn">${hit.length ? `L'écart correspond exactement à : ${hit.map(l => `${esc(l.t)} (${fd(l.day)}, ${eur(l.v)})`).join(" et ")}. Opération peut-être refusée ou annulée. ${btn("impfix", "Ne pas la compter", "sm")}` : "Une ligne manque, est en double ou a été refusée."}</div>`;
  }
  $("#iw").innerHTML = w;
}
async function saveImp() {
  const miss = imp.L.filter(l => xOpts(l) && !l.x); if (miss.length) return toast(`${miss.length} ligne(s) sans détail choisi, ex. « ${miss[0].t} »`);
  const I = imp, M = already(), old = cfg(), ts = Date.now(), jobs = I.L.map((l, i) => {
    const b = { d: l.day, m: l.m.trim(), n: l.n || l.t, by: me, ts: new Date(l.d).getTime() || ts + i }, a = Math.abs(l.v), who = b.m || "À préciser";
    if (l.kind === "buy") return ["purchases", l.id, l.v < 0 ? { ...b, m: who, t: l.x, q: 1, amt: a, pay: "caisse", remb: false } : { ...b, m: who, t: l.x, q: 1, amt: -a, pay: "caisse", remb: false }];
    return ["entries", l.id, l.kind === "rev" ? { ...b, m: who, c: "x:" + l.x, p: "", amt: l.v, st: "recu", recd: l.day } : l.kind === "bank" ? { ...b, m: who, c: "bank", p: l.x, amt: l.v, step: "done", st: "recu", recd: l.day } : { ...b, k: l.kind, v: l.v }];
  });
  if (I.cfg) { const { id, ...o } = old; jobs.push(["entries", "cfg", { ...o, ...I.cfg, k: "cfg", ts: 1, by: me }]); }
  imp = null; page = "pilotage";
  try { await Promise.all(jobs.map(([c, id, d]) => store.put(c, id, d))); const G = {}; M.forEach(x => Object.assign(G[x.o.id] ||= {}, x.d)); await Promise.all(Object.entries(G).map(([id, d]) => store.patch("entries", id, d))); toast(`${I.L.length} ligne(s) importée(s)`); } catch (e) { fail(e); }
  render(true); scrollTo(0, 0);
}
function exportCsv() {
  const q = v => /[;"\n]/.test(v = String(v ?? "")) ? `"${v.replace(/"/g, '""')}"` : /^[=+@]/.test(v) ? "'" + v : v, n = v => String(v).replace(".", ","); let b = 0;
  const t = "Date;Libellé;Personne;Montant;Solde\n" + C.ledger(S).map(x => [x.d, x.t, x.who, n(x.v), n(b = C.r2(b + x.v))].map(q).join(";")).join("\n");
  if (DEMO) return copy(t);
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + t], { type: "text/csv" })); a.download = `caisse-bde-${C.day()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5e3);
}

/* ---------- à faire ---------- */
function todos() {
  const T = [], t = C.day(), soon = C.addDays(t, 7), push = (d, txt, sub, a, c = "", h = "") => T.push({ d: d || "9", txt, sub, a, c, h });
  for (const o of ops()) {
    const f = C.filled(o), s = C.opState(o), lab = `${plats(o)}, ${o.m || "sans groupe"}`, go = `op:${o.id}`;
    if (twice(o)) push("0", `${twice(o)} virement(s) comptés deux fois`, `${lab} : ouvre l'opération et clique sur « Corriger »`, go, "bad", "Solde faux");
    if (s.stage === "result") push("0", "Saisir le résultat", `${lab} : ${o.t1} et ${o.t2}`, go, "bad", "Résultat");
    if (s.stage === "prep") {
      const av = f.filter(x => C.cost(o, x) && !x.av && !x.pl), pl = f.filter(x => !x.pl);
      if (C.missing(o)) push(o.dt, `${C.missing(o)} combinaison(s) sans joueur`, lab, go, "bad", fdt(o.dt));
      if (av.length) push(o.dt, `Envoyer ${eur(av.reduce((a, x) => a + C.cost(o, x), 0))} à ${av.length} joueur(s)`, lab + " : " + av.map(x => x.m).join(", "), go, "warn", fdt(o.dt));
      if (pl.length) push(o.dt, `${pl.length} pari(s) à placer`, lab + " : " + pl.map(x => x.m).join(", "), go, "warn", fdt(o.dt));
    }
  }
  for (const d of C.debts(S)) if (Math.abs(d.v) >= .01) push(d.v > 0 ? "5" : "6", d.v > 0 ? `Récupérer ${eur(d.v)} auprès de ${d.m}` : `Rembourser ${eur(-d.v)} à ${d.m}`, uniq(d.lines.map(l => l.t)).join(", "), "go:dettes");
  const fg = {}; for (const f of C.freebets(S.entries, t)) if (f.exp && f.exp <= soon) (fg[f.p + f.exp] ||= []).push(f);
  for (const L of Object.values(fg)) push(L[0].exp, `${eur(L.reduce((a, f) => a + f.v, 0))} de freebets ${L[0].p} ${L[0].late ? "expirés" : "à utiliser"}`, uniq(L.map(f => f.m)).join(", "), "go:paris:freebets", L[0].late ? "bad" : "warn", fd(L[0].exp));
  for (const b of banks()) if (b.dl && b.dl <= soon && !["cond", "paid", "done"].includes(C.stepOf(b))) push(b.dl, `Conditions ${b.p} à remplir`, b.m + (b.n ? " : " + b.n : ""), `bank:${b.id}`, b.dl < t ? "bad" : "warn", fd(b.dl));
  const lo = C.loose(S.entries); if (lo.length) push("1", `${lo.length} virement(s) de paris à rattacher`, `${eur(Math.abs(C.total(lo)))} sans joueur ni opération. Indique à qui ils ont été versés et pour quel pari.`, "go:paris", "warn");
  const u = S.purchases.filter(p => !p.pay).length; if (u) push("8", `${u} achat(s) sans mode de paiement`, "Tant que ce n'est pas précisé, ils ne comptent ni dans la caisse ni dans les dettes.", "go:caisse:achats", "warn");
  return T.sort((a, b) => a.d < b.d ? -1 : 1);
}

/* ---------- pages ---------- */
const hd = (t, b = "") => `<div class="top"><h1>${t}</h1><div class="acts">${b}</div></div>`;
const btn = (a, t, c = "") => `<button class="b ${c}" data-a="${a}">${t}</button>`;
const sec = (t, b, x = "") => `<section><div class="hd"><h2>${t}</h2>${x}</div>${b}</section>`;
const seg = (L, on) => `<div class="seg">${L.map(([k, t]) => `<button class="${k === on ? "on" : ""}" data-a="go:${page}:${k}">${t}</button>`).join("")}</div>`;
const none = t => `<p class="empty">${t}</p>`;
const bars = (L, lim) => { const M = Math.max(1, ...L.map(x => Math.max(x[1], x[2] || 0))); return `<div class="bars">${L.map(([n, v, b]) => `<div class="bar"><span>${esc(n)}</span><div><i class="${b && v > b && lim !== "rev" ? "over" : ""}" style="width:${Math.max(0, v) / (lim && b ? Math.max(b, v) : M) * 100}%"></i></div><span>${eur(v)}${lim ? `<small> / ${b ? eur(b) : "pas prévu"}</small>` : ""}</span></div>`).join("")}</div>`; };
function revenue() {
  const o = {}; for (const e of revs()) if (e.st === "recu") o[catName(e.c)] = C.r2((o[catName(e.c)] || 0) + +e.amt);
  const b = C.r2(ops().reduce((a, x) => a + C.opState(x).net, 0)); if (b || o["Paris sportifs"]) o["Paris sportifs"] = C.r2((o["Paris sportifs"] || 0) + b); return o;
}
const P = {};
P.pilotage = () => {
  const L = C.ledger(S), cash = C.total(L), D = C.debts(S), held = ops().reduce((a, o) => a + C.opState(o).held, 0) - C.loose(S.entries).reduce((a, e) => a + +e.v, 0), R = revenue(), tot = Object.values(R).reduce((a, b) => a + b, 0), goal = +cfg().goal || 0, T = todos();
  const wait = revs().filter(e => e.st !== "recu" && !(e.c === "bank" && C.stepOf(e) === "paid")).reduce((a, e) => a + +e.amt, 0);
  const pos = D.filter(d => d.v > 0).reduce((a, d) => a + d.v, 0), neg = D.filter(d => d.v < 0).reduce((a, d) => a - d.v, 0);
  return hd("Pilotage", btn("rev", "Revenu") + btn("buy", "Achat") + btn("newop", "Opération de paris", "pri")) +
    `<div class="band"><small>En caisse aujourd'hui</small><div class="big">${eur(cash)}</div>${goal ? `<div class="goal"><i style="width:${Math.min(100, Math.max(0, tot / goal * 100))}%"></i></div><small>${eur(tot)} de revenus sur un objectif de ${eur(goal)}</small>` : `<small>${eur(tot)} de revenus encaissés ou gagnés</small>`}
    <div class="figs"><div><small>Misé chez les joueurs</small><b>${eur(held)}</b></div><div><small>À récupérer</small><b>${eur(pos)}</b></div><div><small>À rembourser</small><b>${eur(neg)}</b></div><div><small>Autres revenus attendus</small><b>${eur(wait)}</b></div></div></div>` +
    `<div class="two"><div>${sec("À faire", T.length ? T.map(x => `<button class="li" data-a="${esc(x.a)}"><span class="g"><b>${esc(x.txt)}</b><small>${esc(x.sub)}</small></span>${x.h ? tag(x.h, x.c) : ""}</button>`).join("") : none("Rien d'urgent."))}</div><div>` +
    sec("Évolution de la caisse", L.length ? `<div id="chart"></div>` : none("La courbe apparaît au premier mouvement."), `<button class="link" data-a="go:caisse">Voir le journal</button>`) +
    sec("Revenus par source", Object.keys(R).length ? bars(Object.entries(R).sort((a, b) => b[1] - a[1])) : none("Aucun revenu encaissé.")) + `</div></div>`;
};
P.paris = () => {
  if (ed) return editor(); const o = openOp && S.entries.find(e => e.id === openOp); if (o) return opView(o);
  const t = sub || "ops", H = hd("Paris sportifs", btn("newop", "Nouvelle opération", "pri")) + seg([["ops", "Opérations"], ["freebets", "Freebets"], ["groupes", "Groupes"], ["comptes", "Comptes"], ["bilan", "Bilan"]], t);
  if (t === "freebets") {
    const F = C.freebets(S.entries), by = names("platforms").map(p => [p, F.filter(f => f.p === p && !f.late).reduce((a, f) => a + f.v, 0)]).filter(x => x[1]);
    return H + (by.length ? sec("Disponibles par plateforme", bars(by) + `<p class="mut">Valeur estimée : ${eur(by.reduce((a, x) => a + x[1], 0) * conv())} (à ${Math.round(conv() * 100)} % du montant).</p>`) : "") +
      sec("Par joueur", F.length ? F.map(f => `<div class="li"><span class="g"><b>${esc(f.m)}</b><small>${esc(f.p)}${f.exp ? ", expire le " + fd(f.exp) : ""}</small></span>${f.late ? tag("Expiré", "bad") : ""}<span class="v">${eur(f.v)}</span>${f.manual ? `<button class="b sm del" data-a="del:entries:${f.id}">Supprimer</button>` : ""}</div>`).join("") : none("Aucun freebet. Ils s'ajoutent seuls quand un résultat donne droit à un remboursement en freebets."), btn("fb", "Ajouter", "sm"));
  }
  if (t === "groupes") { const G = S.entries.filter(e => e.k === "grp"); return H + sec("Groupes", G.length ? G.map(g => `<button class="li" data-a="grp:${g.id}"><span class="g"><b>${esc(g.n)}</b><small>${esc(g.ms.join(", "))}</small></span>${tag(g.ms.length + " joueurs", g.ms.length >= 9 ? "ok" : "warn")}</button>`).join("") : none("Crée un groupe pour répartir les combinaisons en un clic."), btn("grp:", "Nouveau groupe", "sm")); }
  if (t === "comptes") {
    const pl = names("platforms"), M = [...S.members].sort((a, b) => a.name.localeCompare(b.name, "fr"));
    const left = M.map(m => pl.filter(p => free(m.name, p)).length), nb = left.reduce((a, b) => a + b, 0);
    return H + (nb ? `<div class="sum"><div><small>Bonus encore disponibles</small><b>${nb}</b></div><div><small>Groupes de 9 possibles</small><b>${C.groupsLeft(left)}</b></div></div><p class="mut">En mélangeant les plateformes, avec 9 joueurs différents par opération.</p>` : "") +
      sec("Qui peut jouer où", M.length ? `<p class="mut" style="padding:10px 0">Chacun joue sur son propre compte. « Bonus utilisé » apparaît dès que le joueur est placé dans une opération avec pari remboursé.</p><div class="scroll"><table><tr><th class="name">Joueur</th>${pl.map(p => `<th>${esc(p)}<br><small>${M.filter(m => free(m.name, p)).length} disponible(s)</small></th>`).join("")}</tr>${M.map(m => `<tr><td class="name"><b>${esc(m.name)}</b></td>${pl.map(p => `<td>${bonusUsed(m.name, p) ? tag("Bonus utilisé", "ac") : `<select class="a-${m.acc?.[p] || ""}" data-acc="${m.id}" data-p="${esc(p)}" aria-label="${esc(m.name + ", " + p)}">${opt(ACC, m.acc?.[p] || "")}</select>`}</td>`).join("")}</tr>`).join("")}</table></div>` : none("Ajoute les membres dans Équipe."), btn("import:acc", "Coller depuis Excel", "sm"));
  }
  if (t === "bilan") {
    const O = ops().filter(o => C.resK(o) !== null), sum = f => { const r = {}; O.forEach(o => { const s = C.opState(o); (r[f(o)] ||= { n: 0, v: 0 }).n++; r[f(o)].v += s.net; }); return Object.entries(r).sort((a, b) => b[1].v - a[1].v); };
    const tb = f => `<table><tr><th></th><th>Opérations</th><th>Bilan</th></tr>${sum(f).map(([k, x]) => `<tr><td>${esc(k)}</td><td>${x.n}</td><td>${sg(x.v)}</td></tr>`).join("")}</table>`, old = revs().filter(e => e.c === "bet");
    const ts = f => { const R = {}; O.forEach(o => C.filled(o).forEach(x => { const q = R[f(o, x)] ||= { n: 0, v: 0, f: 0 }, z = C.slotState(o, x); q.n++; q.v += z.net; q.f += z.fb; })); return `<table><tr><th></th><th>Paris</th><th>Bilan cash</th><th>Freebets</th></tr>${Object.entries(R).sort((a, b) => b[1].v - a[1].v).map(([k, x]) => `<tr><td>${esc(k)}</td><td>${x.n}</td><td>${sg(x.v)}</td><td>${eur(x.f)}</td></tr>`).join("")}</table>`; };
    return H + (O.length ? sec("Par plateforme", ts((o, x) => C.platOf(o, x))) + sec("Par type de mise", ts((o, x) => BT[C.term(o, x).bt])) + sec("Par groupe", tb(o => o.m || "Sans groupe")) : none("Le bilan se remplit quand un résultat est saisi.")) + (old.length ? sec("Anciennes saisies", old.map(revLine).join("")) : "");
  }
  const O = ops(), line = o => { const s = C.opState(o), [l, c] = STAGE[s.stage]; return `<button class="li" data-a="op:${o.id}"><span class="g"><b>${esc(o.t1)} et ${esc(o.t2)}</b><small>${esc(plats(o))}, ${esc(o.m || "sans groupe")}, ${BT[o.bt].toLowerCase()}, ${fdt(o.dt)}</small></span>${tag(l, c)}${C.resK(o) !== null ? sg(s.net) : `<span class="v">${eur(C.filled(o).reduce((a, x) => a + C.cost(o, x), 0))}</span>`}</button>`; };
  const lo = C.loose(S.entries), A = O.filter(o => C.opState(o).stage !== "done"), Z = O.filter(o => C.opState(o).stage === "done");
  return H + sec("En cours", A.length ? A.map(line).join("") : none("Aucune opération en cours.")) + (lo.length ? sec(`Virements à rattacher (${lo.length})`, advList(lo)) : "") + (Z.length ? sec("Clôturées", Z.map(line).join("")) : "");
};
/* Virements importés : à qui l'argent est parti (to), et pour quel pari. Le destinataire peut être différent du joueur. */
function advSlots(v) {
  return ops().filter(o => o.res !== "void").flatMap(o => C.filled(o).filter(s => v < 0 ? C.cost(o, s) && !(s.av && s.advId) : C.resK(o) !== null && C.slotState(o, s).due > 0 && !(+s.bk && s.retId)).map(s => [`${o.id}:${s.k}`, `${s.m}, ${C.platOf(o, s)}, ${C.comb(s.c)} (${o.t1} et ${o.t2})`]));
}
function advList(L) {
  const out = advSlots(-1), back = advSlots(1), P = players();
  return `<p class="mut" style="padding:10px 0">« Versé à » : la personne qui a reçu l'argent. « Pour » : le pari ou le joueur concerné. Choisir un pari rattache le virement et le retire de cette liste.</p><datalist id="ppl">${opt(people())}</datalist>` + L.map(e => {
    const sl = e.v < 0 ? out : back;
    return `<div class="av"><span><b>${fd(e.d)}</b> ${sg(e.v)}</span><label>${e.v < 0 ? "Versé à" : "Reçu de"}<input data-to="${e.id}" list="ppl" value="${esc(e.to)}" placeholder="Nom" autocomplete="off"></label><label>Pour<select data-for="${e.id}"><option value="">Choisir…</option>${sl.length ? `<optgroup label="Un pari">${opt(sl)}</optgroup>` : ""}<optgroup label="Un joueur, sans pari pour l'instant">${opt(uniq([...P, e.m]).map(n => ["m:" + n, n]), e.m ? "m:" + e.m : "")}</optgroup></select></label></div>`;
  }).join("");
}
/* Rattache un virement à un pari précis, même si le montant diffère de la mise prévue */
function attach(e, id, k) {
  const o = op(id), s = C.slotAt(o, k), p = `slots.${k}.`, v = Math.abs(e.v);
  patchOp(o, e.v < 0 ? { [p + "av"]: true, [p + "avd"]: e.d, [p + "advId"]: e.id, [p + "ava"]: Math.abs(v - C.cost(o, s)) < .005 ? null : v, [p + "to"]: e.to && C.key(e.to) !== C.key(s.m) ? e.to : "", [p + "nw"]: false } : { [p + "bk"]: v, [p + "bkd"]: e.d, [p + "retId"]: e.id });
  toast(`Rattaché à ${s.m}`);
}
function fTo(o, s) {
  form(`Avance de ${s.m}`, [{ id: "to", l: "Versée à", v: s.to || s.m, list: people(), h: "La personne qui a reçu l'argent, si ce n'est pas le joueur." }], x => { tog(o.id, s.k, { to: C.key(x.to) === C.key(s.m) ? "" : x.to }); });
}
/* Associe les virements importés aux joueurs : même montant, et même prénom si le virement en porte un */
function links(o) {
  const L = C.loose(S.entries), d = {}, settled = C.resK(o) !== null, take = (v, m) => { const ok = e => Math.abs(e.v - v) < .005, i = [L.findIndex(e => ok(e) && e.m && C.key(e.m) === C.key(m)), L.findIndex(e => ok(e) && !e.m)].find(x => x >= 0); return i == null ? null : L.splice(i, 1)[0]; };
  for (const s of C.filled(o)) {
    const c = s.av ? C.sentOf(o, s) : C.cost(o, s), a = c && !(s.av && s.advId) && take(-c, s.m); if (a) Object.assign(d, { [`slots.${s.k}.av`]: true, [`slots.${s.k}.avd`]: a.d, [`slots.${s.k}.advId`]: a.id, ...(a.to && C.key(a.to) !== C.key(s.m) ? { [`slots.${s.k}.to`]: a.to } : {}) });
    const z = +s.bk || C.slotState(o, s).due, b = settled && (s.av || a) && z > 0 && !(+s.bk && s.retId) && take(z, s.m); if (b) Object.assign(d, { [`slots.${s.k}.bk`]: b.v, [`slots.${s.k}.bkd`]: b.d, [`slots.${s.k}.retId`]: b.id });
  }
  return d;
}
/* Avances ou retours cochés à la main alors que le même virement importé attend encore : l'argent est compté deux fois */
const twice = o => { const d = links(o); return C.filled(o).filter(s => (s.av && !s.nw && d[`slots.${s.k}.advId`]) || (+s.bk && d[`slots.${s.k}.retId`])).length; };
/* Avant de cocher « Avancé » : le virement est-il déjà sur le relevé importé ? */
function askAdv(o, keys, go) {
  const d = links(o), K = keys.filter(k => d[`slots.${k}.advId`]); if (!K.length) return go({});
  dlg(`<h2>Virements déjà importés ?</h2><p>${K.length} virement(s) du même montant, venus de Sumeria, attendent encore un joueur. Est-ce que ce sont ceux-là ?</p>`, `<button class="b" id="an">Non, nouveaux virements</button><button class="b pri" id="ay">Oui, ce sont eux</button>`);
  $("#an").onclick = () => { $("#dlg").close(); go({ nw: true }); };
  $("#ay").onclick = () => { $("#dlg").close(); const p = {}; for (const f in d) if (keys.includes(+f.split(".")[1]) && /\.(av|avd|advId|to)$/.test(f)) p[f] = d[f]; for (const s of C.filled(o)) if (keys.includes(s.k) && !s.av && !d[`slots.${s.k}.advId`] && C.cost(o, s)) { p[`slots.${s.k}.av`] = true; p[`slots.${s.k}.avd`] = C.day(); } patchOp(o, p); toast("Virements rattachés"); };
}
function opView(o) {
  const r = C.resK(o), s = C.opState(o), F = C.forecast(o, conv()), [l, c] = STAGE[s.stage], A = C.slotsOf(o), [h1, h2] = [o.o1, o.o2];
  const cell = k => { const L = A.filter(x => x.c === k && x.m && x.s); return L.length ? `<div class="c ${r === k ? "win" : ""}">${L.map(x => `<div><b>${esc(x.m)}</b>${mix ? `<span class="mut">${esc(C.platOf(o, x))}</span>` : ""}<span>${eur(x.s)} à ${String(x.o).replace(".", ",")}</span>${r === k ? `<span>Touche ${eur(C.payout(o, x, k).cash)}</span>` : ""}</div>`).join("")}${r === null ? `<span>Liste ${sg(F.rows[k].est)}</span>` : ""}</div>` : `<div class="c no">Non couverte</div>`; };
  const PL = C.platsOf(o), T = p => p === o.p ? o : o.off?.[p] || o, fbx = F.rows.some(x => x.fb), mix = PL.length > 1;
  return `<button class="link" data-a="back">Toutes les opérations</button>` + hd(`${esc(o.t1)} et ${esc(o.t2)}`, btn("msg:" + o.id, "Copier les consignes") + (r === null ? btn("edop:" + o.id, "Modifier") : "") + btn("dup:" + o.id, "Dupliquer") + btn("delop:" + o.id, "Supprimer", "del")) +
    `<p>${esc(o.m || "Sans groupe")}, ${fdt(o.dt)} ${tag(l, c)} ${PL.map(p => tag(p + " : " + BT[T(p).bt].toLowerCase() + (T(p).bt === "refund" ? ` en ${T(p).rc === "cash" ? "cash" : "freebets"}, ${eur(T(p).rm)} max` : ""))).join(" ")}</p>
    <div class="sum">${r === null ? `<div><small>Argent engagé</small><b>${eur(F.out)}</b></div><div><small>Pire cas</small><b>${sg(F.min)}</b></div><div><small>Meilleur cas</small><b>${sg(F.max)}</b></div>` : `<div><small>Bilan en cash</small><b>${sg(s.net)}</b></div>${s.fb ? `<div><small>Freebets gagnés</small><b>${eur(s.fb)}</b></div>` : ""}<div><small>Reste à récupérer</small><b>${eur(A.reduce((a, x) => a + (x.m ? Math.max(0, C.slotState(o, x).debt) : 0), 0))}</b></div>`}</div>${r === null && fbx ? `<p class="mut">En cash seul : de ${eur(Math.min(...F.rows.map(x => x.cash)))} à ${eur(Math.max(...F.rows.map(x => x.cash)))}. Freebets comptés à ${Math.round(conv() * 100)} % de leur montant.</p>` : ""}` +
    (twice(o) ? `<div class="note bad">${twice(o)} virement(s) semblent comptés deux fois : une fois ici, une fois dans le relevé importé. ${btn("link:" + o.id, "Corriger", "sm")}</div>` : "") +
    (r === null ? C.uncovered(o).map(c => `<div class="note bad">${C.comb(c)} n'est pas couverte : si elle sort, aucun joueur ne gagne. ${btn(`cover:${o.id}:${c}`, "Ajouter un remplaçant", "sm")}</div>`).join("") : "") +
    sec("Les 9 combinaisons", `<div class="grid"><div class="h"></div>${C.L3.map((x, j) => `<div class="h">${x}<small>${esc(o.t2)}<br>cote ${String(h2[j]).replace(".", ",")}</small></div>`).join("")}${C.L3.map((x, i) => `<div class="h rh">${x}<small>${esc(o.t1)}<br>${String(h1[i]).replace(".", ",")}</small></div>` + [0, 1, 2].map(j => cell(i * 3 + j)).join("")).join("")}</div>`) +
    sec("Résultat", `<div class="fs"><label>${esc(o.t1)}<select id="r1">${opt([["0", "1"], ["1", "N"], ["2", "2"]], Array.isArray(o.res) ? o.res[0] : "", "Choisir…")}</select></label><label>${esc(o.t2)}<select id="r2">${opt([["0", "1"], ["1", "N"], ["2", "2"]], Array.isArray(o.res) ? o.res[1] : "", "Choisir…")}</select></label></div><div class="acts">${btn("res:" + o.id, "Valider le résultat", "pri")}${r === null ? btn("void:" + o.id, "Opération annulée") : btn("unres:" + o.id, "Effacer le résultat")}</div>${o.res === "void" ? `<p class="note">Opération annulée : les mises sont à récupérer.</p>` : ""}`) +
    sec("Suivi par joueur", A.filter(x => x.m && x.s).map(x => {
      const z = C.slotState(o, x), b = Math.abs(z.debt) < .005, ck = (a, t, on, dis) => `<button class="ck ${on ? "on" : ""}" data-a="${a}:${o.id}:${x.k}" aria-pressed="${!!on}"${dis ? " disabled" : ""}>${t}</button>`;
      return `<div class="li"><span class="g"><b>${esc(x.m)}</b>${x.err ? " " + tag("Erreur", "bad") : ""}<small>${esc(C.platOf(o, x))}, ${C.comb(x.c)}, ${eur(x.s)}${C.term(o, x).bt === "freebet" ? " de freebet" : ""}${r !== null && z.due > 0 ? `, à rendre ${eur(z.due)}` : ""}${z.fb ? `, gagne ${eur(z.fb)} de freebets` : ""}${x.av && x.to ? `<br>Avance versée à ${esc(x.to)}` : ""}</small></span><span class="steps">${C.cost(o, x) ? ck("av", "Avancé", x.av) : ""}${ck("pl", "Placé", x.pl)}${x.c < 0 && r !== null ? ck("won", x.w ? "Gagné" : "Perdu", x.w) : ""}${r !== null && (z.due > 0 || +x.bk) ? ck("bk", b ? "Rendu" : "À rendre", b) : ""}${x.av && C.cost(o, x) ? `<button class="b sm" data-a="to:${o.id}:${x.k}">Versé à</button>` : ""}${r === null ? `<button class="b sm" data-a="oops:${o.id}:${x.k}">Erreur ?</button>` : ""}</span></div>`;
    }).join("") || none("Aucun joueur."), `<span class="acts">${Object.keys(links(o)).length ? btn("link:" + o.id, "Rattacher les virements", "sm pri") : ""}${A.some(x => x.m && C.cost(o, x)) ? btn("allav:" + o.id, "Tout avancé", "sm") : ""}${btn("allpl:" + o.id, "Tout placé", "sm")}${r !== null ? btn("allbk:" + o.id, "Tout rendu", "sm") : ""}</span>`);
}

/* Remplaçant : joueurs absents de l'opération, ceux dont un bonus est libre en premier */
function subs9(o) {
  const used = new Set(C.filled(o).map(s => C.key(s.m))), pl = names("platforms"), best = n => [o.p, ...pl.filter(p => p !== o.p)].filter(p => free(n, p, o.id)).sort((a, b) => (accOf(n, b) === "ok") - (accOf(n, a) === "ok"))[0];
  return players().filter(n => !used.has(C.key(n))).map(n => ({ n, p: best(n) })).sort((a, b) => (accOf(b.n, b.p) === "ok") - (accOf(a.n, a.p) === "ok") || !!b.p - !!a.p);
}
const subOpts = o => subs9(o).map(x => [x.n, x.n + (x.p ? ` (${x.p}${accOf(x.n, x.p) === "can" ? ", compte à créer" : ""})` : " (aucun bonus libre)")]);
/* Ajoute le remplaçant avec la mise qui réaligne le bilan. n : opération déjà corrigée, d : champs à enregistrer */
function withSub(n, d, m, c) {
  const k = Math.max(8, ...Object.keys(n.slots).map(Number)) + 1, p = subs9(n).find(x => x.n === m)?.p || n.p, sl = { m, c, s: 1, ...(p !== n.p ? { p } : {}) };
  if (p !== n.p && !n.off?.[p]) { n.off = { ...n.off, [p]: offerOf(p) }; d.off = n.off; }
  n.slots[k] = sl; const i = C.slotsOf(n).findIndex(s => s.k === k), max = Math.max(...C.slotsOf(n).map(s => s.s)); sl.s = C.balanced(n, max, conv())[i] || 0; d[`slots.${k}`] = sl; return { k, p, s: sl.s };
}
const doneSub = (m, q, c) => toast(q.s ? `${m} : ${eur(q.s)} sur ${C.comb(c)}, chez ${q.p}` : `${m} ajouté : indique sa mise avec « Modifier »`);
function fCover(o, c) {
  form(`Couvrir ${C.comb(c)}`, [{ id: "m", l: "Remplaçant", opts: subOpts(o), ph: "Choisir…", req: 1, h: "La plateforme et la mise sont proposées automatiquement. Tu peux les changer ensuite avec « Modifier »." }], x => { const n = structuredClone(o), d = {}, q = withSub(n, d, x.m, c); patchOp(o, d); doneSub(x.m, q, c); });
}
function fOops(o, s) {
  form(`Erreur de ${s.m}`, [{ id: "c", l: `Pari réellement joué (prévu : ${C.comb(s.c)})`, opts: COMB, v: s.c, h: "« Autre pari » : autre match, pari simple, etc. Tu diras à la fin s'il est gagné." }, { id: "s", l: "Mise réellement jouée (€)", type: "num", v: s.s, req: 1 }, { id: "o", l: "Cote réellement obtenue", type: "num", v: null, ph: s.c < 0 ? "" : String(s.o).replace(".", ",") }, { id: "m", l: "Remplaçant pour l'issue prévue", opts: subOpts(o), ph: "Personne pour l'instant" }], x => {
    const c = +x.c, moved = c !== s.c; if (c < 0 && !(x.o > 1)) return "Indique la cote du pari joué."; if (!(x.s > 0)) return "Indique la mise."; if (x.m && !moved) return "Le pari joué est celui prévu : pas besoin de remplaçant.";
    const n = structuredClone(o), t = n.slots[s.k], d = {}, set = (k, v) => { t[k] = v; d[`slots.${s.k}.${k}`] = v; };
    if (x.s !== s.s) { if (s.av) set("ava", C.sentOf(o, s)); set("s", x.s); } if (x.o > 1) set("o", x.o); else if (moved && t.o) set("o", 0); if (moved) { set("c", c); set("err", true); } set("pl", true);
    let q; if (x.m) q = withSub(n, d, x.m, s.c); patchOp(o, d); if (q) doneSub(x.m, q, s.c); else toast("Erreur notée");
  });
}

/* ---------- éditeur d'opération ---------- */
function openEditor(o) {
  ed = o ? structuredClone(o) : { p: "", m: "", t1: "", t2: "", dt: "", o1: ["", "", ""], o2: ["", "", ""], bt: "refund", rc: "fb", rp: 100, rm: 100, fx: 7, slots: {}, max: 100 };
  ed.slots ||= {}; for (let k = 0; k < 9; k++) ed.slots[k] ||= {}; ed.max ||= Math.max(...C.slotsOf(ed).map(s => s.s)) || 100;
  page = "paris"; openOp = null; render(true); scrollTo(0, 0);
}
/* Combinaisons à doubler en priorité : les moins doublées, puis les plus petites cotes (donc les plus grosses mises) */
function extraC(n) {
  const ed0 = clean(), A = C.slotsOf(ed0), cnt = Array(9).fill(0), out = []; A.forEach(s => s.k > 8 && s.c >= 0 && cnt[s.c]++);
  for (let q = 0; q < n; q++) { const c = [...cnt.keys()].sort((a, b) => cnt[a] - cnt[b] || (C.odd(ed0, a) || 99) - (C.odd(ed0, b) || 99) || a - b)[0]; cnt[c]++; out.push(c); }
  return out;
}
const COMB = [0, 1, 2, 3, 4, 5, 6, 7, 8, -1].map(c => [c, C.comb(c)[0].toUpperCase() + C.comb(c).slice(1)]);
function editor() {
  ed.off ||= {}; C.platsOf(ed).forEach(p => { if (p !== ed.p) ed.off[p] ||= offerOf(p); });
  const n = v => esc(String(v ?? "").replace(".", ",")), I = (id, v, l) => `<label>${l}<input data-e="${id}" inputmode="decimal" value="${n(v)}"></label>`, G = S.entries.filter(e => e.k === "grp");
  const M = (x, t) => `<div class="match"><label class="w">Match ${x}<input data-e="t${x}" value="${esc(ed["t" + x])}" placeholder="Équipe A – Équipe B"></label>${C.L3.map((l, i) => I(`o${x}.${i}`, ed["o" + x][i], "Cote " + l)).join("")}</div>`;
  return `<button class="link" data-a="edx">Annuler</button>` + hd(ed.id ? "Modifier l'opération" : "Nouvelle opération", btn("edsave", "Enregistrer", "pri")) +
    `<div class="fs"><label>Plateforme principale<select data-e="p" data-r>${opt(names("platforms"), ed.p, "Choisir…")}</select></label><label>Coup d'envoi du premier match<input type="datetime-local" data-e="dt" value="${esc(ed.dt)}"></label></div>
    ${C.platsOf(ed).concat(ed.p ? [] : [""]).map(p => { const o = p === ed.p ? ed : ed.off[p], x = p === ed.p ? "" : `off.${p}.`; return `<div class="offer" data-o="${esc(p)}"><h3>${esc(p ? "Conditions " + p : "Conditions du bonus")}</h3><div class="fs"><label>Type de mise<select data-e="${x}bt">${opt(Object.entries(BT), o.bt)}</select></label><label class="rf">Remboursé en<select data-e="${x}rc">${opt([["fb", "Freebets"], ["cash", "Cash"]], o.rc)}</select></label><label class="rf">Dans quel cas<select data-e="${x}rw">${opt([["", "Si le pari perd"], ["1", "Même s'il gagne"]], o.rw ? "1" : "")}</select></label>${I(x + "rp", o.rp, "Part remboursée (%)").replace("<label", '<label class="rf"')}${I(x + "rm", o.rm, "Plafond (€)").replace("<label", '<label class="rf"')}<label class="rf fx">Freebets valables (jours)<input data-e="${x}fx" inputmode="numeric" value="${n(o.fx)}"></label></div></div>`; }).join("")}
    <div class="two" style="gap:12px">${M(1)}${M(2)}</div>
    <div class="fs" style="align-items:end"><label>Groupe<select id="eg">${opt(G.map(g => [g.id, g.n]), G.find(g => g.n === ed.m)?.id, "Sans groupe")}</select></label>${I("max", ed.max, "Mise maximale par joueur (€)")}</div>
    <div class="acts">${btn("edbal", "Équilibrer les mises", "pri")}${btn("edeq", "Mises égales")}${btn("edauto", "Proposer des joueurs")}${btn("edrot", "Décaler les joueurs")}</div>
    <div class="sum" id="es"></div><div id="ew"></div>
    <div class="er hh"><span>Issue</span><span>Joueur</span><span>Plateforme</span><span>Mise (€)</span><span>Cote</span><span class="o">Bilan liste</span></div>
    ${C.slotsOf(ed).map(s => `<div class="er">${s.k < 9 && s.c === s.k ? `<b class="cb">${C.comb(s.c)}</b>` : `<select class="cb" data-e="slots.${s.k}.c" data-r aria-label="Combinaison">${opt(COMB, s.c)}</select>`}<select class="pl" data-e="slots.${s.k}.m" data-r aria-label="Joueur">${opt(uniq([...players(), s.m]), s.m, "Joueur…")}</select><select class="pf" data-e="slots.${s.k}.p" data-r aria-label="Plateforme">${opt(names("platforms").filter(p => p === C.platOf(ed, s) || !s.m || !["no"].includes(accOf(s.m, p))).map(p => [p, p + (!s.m || !accOf(s.m, p) ? "" : bonusUsed(s.m, p, ed.id) || accOf(s.m, p) === "used" ? " (bonus pris)" : accOf(s.m, p) === "can" ? " (à créer)" : "")]), C.platOf(ed, s), "Plateforme…")}</select><input data-e="slots.${s.k}.s" inputmode="decimal" aria-label="Mise" value="${n(ed.slots[s.k].s)}"><input data-e="slots.${s.k}.o" inputmode="decimal" aria-label="Cote" value="${n(ed.slots[s.k].o)}"><span class="o" id="eo${s.k}"></span></div>`).join("")}
    <div class="acts" style="margin-top:12px">${btn("edadd", "Ajouter un joueur")}${C.slotsOf(ed).length > 9 ? btn("edless", "Retirer le dernier") : ""}</div>
    <p class="mut" style="margin-top:12px">« Équilibrer les mises » partage la mise quand plusieurs joueurs sont sur la même combinaison, et ne touche pas aux paris déjà placés. La cote d'une combinaison est le produit des deux cotes. Chaque plateforme a ses propres cotes : corrige celle du joueur si la sienne est différente.</p>`;
}
const clean = () => { const e = structuredClone(ed), z = v => C.num(v) || 0; e.o1 = e.o1.map(z); e.o2 = e.o2.map(z); for (const o of [e, ...Object.values(e.off || {})]) { for (const k of ["rp", "rm", "fx"]) o[k] = z(o[k]); o.rw = !!o.rw; } for (const k in e.slots) { const s = e.slots[k]; if (+k > 8) { if (!s.m) { delete e.slots[k]; continue; } s.c = +s.c || 0; } else if (s.c != null) { s.c = +s.c; if (s.c === +k) { delete s.c; delete s.err; } } s.s = z(s.s); if (z(s.o) > 1) s.o = z(s.o); else delete s.o; if (!s.m) s.m = ""; if (!s.p || s.p === e.p) delete s.p; } const use = C.platsOf(e); for (const p in e.off) if (p === e.p || !use.includes(p)) delete e.off[p]; e.off ||= {}; delete e.max; return e; };
function warns(e) {
  const W = [], f = C.filled(e), dup = f.map(s => s.m).filter((m, i, a) => a.findIndex(x => C.key(x) === C.key(m)) < i), cash = C.total(C.ledger(S));
  if ([...e.o1, ...e.o2].some(x => !(x > 1))) W.push(["bad", "Entre les six cotes (supérieures à 1)."]);
  if (dup.length) W.push(["bad", `Joueur en double : ${uniq(dup).join(", ")}. Un joueur ne couvre qu'une combinaison.`]);
  if (C.missing(e)) W.push(["bad", `${C.missing(e)} combinaison(s) non couverte(s) : si l'une sort, personne ne gagne.`]);
  const on = (s, p = C.platOf(e, s)) => `${s.m} (${p})`, W2 = (c, t, L) => { if (L.length) W.push([c, `${t} : ${L.map(s => on(s)).join(", ")}.`]); }, R = f.filter(s => C.term(e, s).bt === "refund"), P = s => C.platOf(e, s);
  W2("bad", "Bonus déjà pris", R.filter(s => bonusUsed(s.m, P(s), e.id) || accOf(s.m, P(s)) === "used")); W2("bad", "Inscription impossible", f.filter(s => accOf(s.m, P(s)) === "no"));
  W2("warn", "Mise au-dessus du plafond remboursé", R.filter(s => { const T = C.term(e, s); return T.rm && s.s * T.rp / 100 > T.rm; }));
  W2("warn", "Compte à créer", f.filter(s => accOf(s.m, P(s)) === "can")); W2("warn", "Compte pas encore vérifié", f.filter(s => P(s) && ["", "open"].includes(accOf(s.m, P(s))) && !bonusUsed(s.m, P(s), e.id)));
  const FB = C.freebets(S.entries.filter(x => x.id !== e.id)); W2("warn", "Freebet insuffisant", f.filter(s => C.term(e, s).bt === "freebet" && FB.filter(x => !x.late && x.p === P(s) && C.key(x.m) === C.key(s.m)).reduce((a, x) => a + x.v, 0) < s.s));
  const need = f.filter(s => !s.av).reduce((a, s) => a + C.cost(e, s), 0); if (need > cash) W.push(["bad", `Il faut avancer ${eur(need)} et la caisse contient ${eur(cash)}.`]);
  return W;
}
function calcEd() {
  const e = clean(), ok = [...e.o1, ...e.o2].every(x => x > 1), F = C.forecast(e, conv());
  $$(".offer").forEach(b => { const v = k => $(`[data-e$="${k}"]`, b).value; $$(".rf", b).forEach(x => x.hidden = v("bt") !== "refund"); if (v("rc") !== "fb") $(".fx", b).hidden = true; });
  C.slotsOf(e).forEach(s => { const i = $(`[data-e="slots.${s.k}.o"]`); i.placeholder = ok && s.c >= 0 ? String(C.odd(e, s.c)).replace(".", ",") : ""; $("#eo" + s.k).innerHTML = ok && s.c >= 0 && C.filled(e).length ? sg(F.rows[s.c].est) : ""; });
  $("#es").innerHTML = ok && C.filled(e).length ? `<div><small>À avancer</small><b>${eur(F.out)}</b></div><div><small>Pire cas</small><b>${sg(F.min)}</b></div><div><small>Meilleur cas</small><b>${sg(F.max)}</b></div><div><small>Moyenne selon les cotes</small><b>${sg(F.avg)}</b></div>` : "";
  const cs = F.rows.map(x => x.cash), fbn = F.rows.some(x => x.fb) && ok && C.filled(e).length ? `<p class="note">En cash seul : de ${eur(Math.min(...cs))} à ${eur(Math.max(...cs))}. Le reste du bilan vient des freebets, comptés à ${Math.round(conv() * 100)} % de leur montant.</p>` : "";
  $("#ew").innerHTML = fbn + warns(e).map(([c, t]) => `<p class="note ${c}">${esc(t)}</p>`).join("");
}
const edSet = (id, v) => { const p = id.split("."), l = p.pop(); let t = ed; for (const x of p) t = t[x]; t[l] = v; };

/* ---------- autres pages ---------- */
const revLine = e => `<button class="li" data-a="rev:${e.id}"><span class="g"><b>${esc(catName(e.c))}${e.p ? ", " + esc(e.p) : ""}</b><small>${fd(e.d)}, ${esc(e.m)}${e.n ? ", " + esc(e.n) : ""}</small></span>${tag({ recu: "Reçu", val: "Confirmé" }[e.st] || "En attente", e.st === "recu" ? "ok" : "warn")}<span class="v">${eur(e.amt)}</span></button>`;
P.banques = () => {
  const B = banks(); return hd("Parrainages bancaires", btn("bank:", "Nouveau parrainage", "pri")) + (B.length ? `<div class="sum">${[["En cours", ["todo", "open", "cond"]], ["À reverser", ["paid"]], ["Reçu par la liste", ["done"]]].map(([t, k]) => `<div><small>${t}</small><b>${eur(B.filter(b => k.includes(C.stepOf(b))).reduce((a, b) => a + +b.amt, 0))}</b></div>`).join("")}</div>` : "") +
    (B.length ? C.STEPS.map(([k, t]) => { const L = B.filter(b => C.stepOf(b) === k), nx = C.STEPS[C.STEPS.findIndex(s => s[0] === k) + 1]; return L.length ? sec(t, L.map(b => `<div class="li"><button class="link g" style="color:inherit;font-weight:400" data-a="bank:${b.id}"><b>${esc(b.m)}, ${esc(b.p)}</b><small>${b.sp ? "parrain : " + esc(b.sp) + ". " : ""}${b.dl && k !== "done" ? "Limite : " + fd(b.dl) + ". " : ""}${esc(b.n)}</small></button><span class="v">${eur(b.amt)}</span>${nx ? `<button class="b sm" data-a="step:${b.id}:${nx[0]}">${nx[1]}</button>` : ""}</div>`).join("")) : ""; }).join("") : none("Aucun parrainage. Ajoute le premier pour suivre les conditions et les dates limites."));
};
P.caisse = () => {
  const t = sub || "journal", L = C.ledger(S), H = hd("Caisse", btn("rev", "Revenu") + btn("buy", "Achat") + btn("mv", "Mouvement")) + seg([["journal", "Journal"], ["revenus", "Revenus"], ["achats", "Achats"], ["budget", "Budget"]], t);
  const O = {}; S.purchases.forEach(p => O[p.t] = C.r2((O[p.t] || 0) + +p.amt));
  if (t === "revenus") { const R = revs().filter(e => e.c !== "bank"); return H + sec("Revenus hors banques et opérations", R.length ? R.map(revLine).join("") : none("Ventes, événements et sponsors s'affichent ici.")); }
  if (t === "achats") return H + sec("Achats", S.purchases.length ? S.purchases.map(p => `<button class="li" data-a="buy:${p.id}"><span class="g"><b>${esc(p.t)}${(p.q || 1) > 1 ? " × " + esc(p.q) : ""}</b><small>${fd(p.d)}, ${esc(p.m)}${p.n ? ", " + esc(p.n) : ""}</small></span>${!p.pay ? tag("Paiement à préciser", "warn") : p.pay === "caisse" ? tag("Caisse") : p.remb ? tag("Remboursé", "ok") : tag("À rembourser", "warn")}<span class="v">${eur(p.amt)}</span></button>`).join("") : none("Aucun achat."), S.purchases.some(p => !p.pay) ? btn("payall", "Tout marquer payé par la caisse", "sm") : "");
  if (t === "budget") { const b = cfg().bud || {}, T = uniq([...Object.keys(b), ...Object.keys(O)]); return H + sec("Dépensé et prévu", T.length ? bars(T.map(x => [x, O[x] || 0, b[x] || 0]), true) : none("Fixe un budget par type d'achat."), btn("cfg", "Modifier les budgets", "sm")) + (cfg().prev ? sec("Revenus reçus et prévus", bars(Object.entries(cfg().prev).map(([k, v]) => [k, C.r2(revs().filter(e => e.st === "recu" && (e.c === "bank" ? e.p : catName(e.c)) === k).reduce((a, e) => a + +e.amt, 0)), v]), "rev")) : ""); }
  let b = 0; const J = L.map(x => ({ ...x, b: b = C.r2(b + x.v) })).reverse(), mv = S.entries.filter(e => e.k === "mv");
  return H + `<div class="sum"><div><small>Solde</small><b>${eur(C.total(L))}</b></div><div><small>Total des entrées</small><b>${eur(C.total(L.filter(x => x.v > 0)))}</b></div><div><small>Total des sorties</small><b>${eur(-C.total(L.filter(x => x.v < 0)))}</b></div></div>` +
    sec("Journal", J.length ? `<div class="scroll"><table><tr><th>Date</th><th>Libellé</th><th>Qui</th><th>Montant</th><th>Solde</th></tr>${J.map(x => `<tr><td>${fd(x.d)}</td><td>${esc(x.t)}</td><td>${esc(x.who)}</td><td>${sg(x.v)}</td><td>${eur(x.b)}</td></tr>`).join("")}</table></div>` : none("Indique le solde de départ dans Équipe, puis ajoute un premier mouvement."), btn("csv", DEMO ? "Copier en CSV" : "Exporter pour Excel", "sm")) +
    (mv.length ? sec("Mouvements saisis à la main", mv.map(e => `<button class="li" data-a="mv:${e.id}"><span class="g"><b>${esc(e.n)}</b><small>${fd(e.d)} ${esc(e.m)}</small></span>${sg(e.v)}</button>`).join("")) : "");
};
P.dettes = () => {
  const D = C.debts(S), ok = S.entries.filter(e => e.k === "debt" && e.ok), blk = (d, i) => `<section><div class="hd"><h2>${esc(d.m)}</h2><span class="acts" style="align-items:center"><span class="v">${d.v > 0 ? "Doit " + eur(d.v) : d.v < 0 ? "À rembourser " + eur(-d.v) : "Équilibré"}</span>${btn("settle:" + esc(C.key(d.m)), "Tout régler", "sm")}</span></div>${d.lines.map((l, j) => `<div class="li"><span class="g">${esc(l.t)}</span>${`<span class="v">${l.v > 0 ? "doit" : "reçoit"} ${eur(Math.abs(l.v))}</span>`}${l.ref.t === "debt" ? btn("debt:" + l.ref.id, "Modifier", "sm") : ""}${btn(`settle:${esc(C.key(d.m))}:${j}`, "Réglé", "sm")}</div>`).join("")}</section>`;
  return hd("Dettes et remboursements", btn("debt:", "Ajouter une dette", "pri")) + (D.length ? `<div class="sum"><div><small>On doit à la liste</small><b>${eur(D.filter(d => d.v > 0).reduce((a, d) => a + d.v, 0))}</b></div><div><small>La liste doit</small><b>${eur(-D.filter(d => d.v < 0).reduce((a, d) => a + d.v, 0))}</b></div></div>` + D.map(blk).join("") : none("Personne ne doit rien.")) +
    (ok.length ? sec("Dettes réglées", ok.map(e => `<div class="li"><span class="g">${esc(e.m)}, ${esc(e.n)}<small>${fd(e.okd)}</small></span>${sg(e.v)}${btn("undebt:" + e.id, "Rouvrir", "sm")}</div>`).join("")) : "");
};
P.equipe = () => {
  if (imp) return importer();
  const M = [...S.members].sort((a, b) => a.name.localeCompare(b.name, "fr")), list = (t, k) => sec(t, `<p style="padding:10px 0">${esc(DEF[k].join(", "))}</p>${S[k].filter(x => !DEF[k].includes(x.name)).map(x => `<div class="li"><span class="g">${esc(x.name)}</span><button class="b sm del" data-a="del:${k}:${x.id}">Supprimer</button></div>`).join("")}`, btn("item:" + k, "Ajouter", "sm"));
  return hd("Équipe et réglages", btn("file", "Importer un fichier") + btn("import", "Coller depuis Excel") + btn("cfg", "Caisse et budgets", "pri")) + `<div class="two"><div>` +
    sec(`Membres (${M.length})`, M.length ? M.map(m => `<div class="li"><span class="g"><b>${esc(m.name)}</b></span><button class="b sm del" data-a="del:members:${m.id}">Supprimer</button></div>`).join("") : none("Ajoute les prénoms, séparés par des virgules."), btn("item:members", "Ajouter", "sm")) + `</div><div>` +
    list("Plateformes", "platforms") + list("Banques", "banks") + list("Catégories de revenus", "categories") + list("Types d'achat", "buyTypes") + (store.demo ? "" : sec("Anciennes données", `<p class="mut" style="padding:10px 0">Récupère ce qui a été saisi avec un ancien code d'équipe.</p>${btn("old", "Chercher")}`)) + sec("Connexion", `<p class="mut" style="padding:10px 0">${store.demo ? "Données fictives : rien n'est enregistré." : "Connecté : " + esc(me)}</p>${DEMO ? "" : btn("out", store.demo ? "Quitter la démo" : "Se déconnecter")}`) + `</div></div>`;
};

/* ---------- actions ---------- */
const op = id => S.entries.find(e => e.id === id), en = op, buy = id => S.purchases.find(p => p.id === id);
const tog = (id, k, d) => patchOp(op(id), Object.fromEntries(Object.entries(d).map(([a, v]) => [`slots.${k}.${a}`, v])));
const allSlots = (id, f) => { const o = op(id), d = {}; for (const s of C.filled(o)) for (const [a, v] of Object.entries(f(s, o) || {})) d[`slots.${s.k}.${a}`] = v; if (Object.keys(d).length) patchOp(o, d); };
const giveBack = (s, o) => { const z = C.slotState(o, s); return Math.abs(z.debt) < .005 ? null : z.due < 0 ? { av: true, avd: s.avd || C.day(), ava: C.cost(o, s), bk: C.r2(z.due + C.cost(o, s) - C.sentOf(o, s)), bkd: C.day() } : { bk: z.due, bkd: C.day() }; };
function settle(l) {
  const r = l.ref, t = C.day();
  if (r.t === "debt") return patch("entries", r.id, { ok: true, okd: t });
  if (r.t === "buy") return patch("purchases", r.id, { remb: true, rembd: t });
  if (r.t === "bank") return patch("entries", r.id, { step: "done", st: "recu", recd: t });
  const o = op(r.id), s = C.slotAt(o, r.k); return tog(r.id, r.k, C.resK(o) === null ? { av: true, avd: s.avd || t, ava: null } : giveBack(s, o));
}
const A = {
  close: () => $("#dlg").close(), go(p, s) { page = p; sub = s || ""; openOp = ed = imp = null; render(true); try { history.replaceState(null, "", "#" + p); } catch { } scrollTo(0, 0); },
  rev: id => fRev(id && en(id)), buy: id => fBuy(id && buy(id)), bank: id => fBank(id && en(id)), mv: id => fMv(id && en(id)), debt: id => fDebt(id && en(id)), grp: id => fGrp(id && en(id)), fb: fFb, cfg: fCfg, import: k => fImport(k), csv: exportCsv,
  file() { const i = document.createElement("input"); i.type = "file"; i.accept = ".csv,.json"; i.onchange = () => i.files[0] && readFile(i.files[0]); i.click(); },
  impx() { imp = null; render(true); }, impok: () => saveImp(), impfix() { imp.fix.forEach(l => { l.kind = "skip"; l.flag ||= "Peut-être refusée"; }); imp.target = $("#it").value; render(true); },
  undebt: id => patch("entries", id, { ok: false }), del, step: (id, s) => patch("entries", id, { step: s, st: C.STEPS.find(x => x[0] === s)[2], ...(s === "done" ? { recd: C.day() } : {}) }),
  payall: () => S.purchases.filter(p => !p.pay).forEach(p => patch("purchases", p.id, { pay: "caisse" })),
  item: k => form("Ajouter", [{ id: "x", l: "Un ou plusieurs noms, séparés par des virgules", req: 1 }], o => uniq(o.x.split(/[,;\n]+/).map(x => x.trim())).filter(x => !(k === "members" ? S.members.map(m => m.name) : names(k)).some(y => C.key(y) === C.key(x))).forEach(name => run(store.add(k, k === "members" ? { name, acc: {} } : { name })))),
  settle(m, j) { const d = C.debts(S).find(x => C.key(x.m) === m); if (!d) return; (j == null ? d.lines : [d.lines[j]]).reduce((p, l) => p.then(() => settle(l)), Promise.resolve()).then(() => toast("Réglé")); },
  op(id) { page = "paris"; openOp = id; ed = null; render(true); scrollTo(0, 0); }, back() { openOp = null; render(true); }, newop: () => openEditor(), edop: id => openEditor(op(id)),
  dup(id) { const o = structuredClone(op(id)); for (const k of ["id", "res", "resd", "ts", "by", "d", "amt", "st"]) delete o[k]; for (const k in o.slots) o.slots[k] = { m: o.slots[k].m, s: o.slots[k].s, ...(o.slots[k].p ? { p: o.slots[k].p } : {}), ...(+k > 8 ? { c: o.slots[k].c } : {}) }; o.dt = ""; openEditor(o); },
  delop(id) { openOp = null; del("entries", id); },
  av: (id, k) => { const o = op(id), s = C.slotAt(o, k), go = x => tog(id, k, { av: !s.av, avd: C.day(), ava: null, advId: null, nw: false, ...(s.av ? { to: "" } : {}), ...x }); s.av ? go({}) : askAdv(o, [+k], go); }, pl: (id, k) => { const s = C.slotAt(op(id), k); tog(id, k, { pl: !s.pl }); },
  bk(id, k) { const o = op(id), s = C.slotAt(o, k); if (Math.abs(C.slotState(o, s).debt) < .005) return tog(id, k, { bk: 0 }); const due = C.slotState(o, s).due; form("Retour de " + s.m, [{ id: "v", l: "Montant rendu au total (€)", type: "num", v: due, req: 1, h: "Attendu : " + eur(due) }], x => tog(id, k, { bk: x.v, bkd: C.day() })); },
  allav: id => { const o = op(id); askAdv(o, C.filled(o).filter(s => !s.av).map(s => s.k), x => allSlots(id, s => s.av ? null : { av: true, avd: C.day(), ...x })); }, allpl: id => allSlots(id, s => s.pl ? null : { pl: true }), allbk: id => allSlots(id, giveBack),
  res(id) { const a = $("#r1").value, b = $("#r2").value, o = op(id); if (a === "" || b === "") return toast("Choisis le résultat des deux matchs"); const np = C.filled(o).filter(s => !s.pl); patchOp(o, { res: [+a, +b], resd: C.day() }); if (np.length) toast(`${np.length} pari(s) non placé(s), comptés sans mise`); },
  link: id => { const d = links(op(id)); patchOp(op(id), d); toast("Virements rattachés"); },
  void: id => patchOp(op(id), { res: "void", resd: C.day() }), unres: id => patchOp(op(id), { res: null }),
  msg(id) { const o = op(id), n = v => String(v).replace(".", ","); const F = C.filled(o), U = F.filter(s => !s.pl), Q = U.length ? U : F; copy(`${uniq(Q.map(s => C.platOf(o, s))).join(", ")}, ${fdt(o.dt)}\n${o.t1} + ${o.t2}\nPari combiné, à placer avant le coup d'envoi :\n\n` + Q.map(s => `${s.m}, sur ${C.platOf(o, s)}${C.term(o, s).bt === "freebet" ? " (freebet)" : ""} : ${s.c < 0 ? "autre pari" : `${C.L3[s.i]} (${o.t1}) et ${C.L3[s.j]} (${o.t2})`}, ${eur(s.s)}, cote ${n(s.o)}`).join("\n") + "\n\nSi la cote a bougé, préviens avant de valider."); },
  to: (id, k) => fTo(op(id), C.slotAt(op(id), k)),
  won: (id, k) => { const s = C.slotAt(op(id), k); tog(id, k, { w: !s.w }); },
  cover: (id, c) => fCover(op(id), +c), oops: (id, k) => fOops(op(id), C.slotAt(op(id), k)),
  edx() { openOp = ed.id || null; ed = null; render(true); },
  edbal() { const e = clean(); if ([...e.o1, ...e.o2].some(x => !(x > 1))) return toast("Entre d'abord les six cotes"); const B = C.balanced(e, C.num(ed.max) || 0, conv()); C.slotsOf(e).forEach((s, n) => ed.slots[s.k].s = B[n]); render(true); },
  edadd() { ed.slots[Math.max(8, ...Object.keys(ed.slots).map(Number)) + 1] = { c: extraC(1)[0] }; render(true); },
  edless() { delete ed.slots[Math.max(...Object.keys(ed.slots).map(Number))]; render(true); },
  edeq() { for (const k in ed.slots) ed.slots[k].s = C.num(ed.max) || 0; render(true); },
  edauto() {
    if (!ed.p) return toast("Choisis d'abord la plateforme principale"); const fb = C.freebets(S.entries), all = names("platforms"), K = C.slotsOf(ed).map(s => s.k), N = K.length;
    const can = (n, p) => (p === ed.p ? ed.bt : "refund") === "freebet" ? fb.some(f => !f.late && f.p === p && C.key(f.m) === C.key(n)) : free(n, p, ed.id), sc = p => n => (accOf(n, p) === "ok" ? 100 : 0) + all.filter(x => free(n, x, ed.id)).length;
    const L = players().filter(n => can(n, ed.p)).sort((a, b) => sc(ed.p)(b) - sc(ed.p)(a)).slice(0, N).map(m => ({ m, p: "" })), rest = players().filter(n => !L.some(x => x.m === n)).map(n => ({ m: n, p: all.filter(p => p !== ed.p && can(n, p)).sort((a, b) => (accOf(n, b) === "ok") - (accOf(n, a) === "ok"))[0], n: all.filter(p => can(n, p)).length })).filter(x => x.p).sort((a, b) => b.n - a.n).slice(0, N - L.length), Z = [...L, ...rest];
    K.forEach((k, n) => { ed.slots[k].m = Z[n]?.m || ""; ed.slots[k].p = Z[n]?.p || ""; }); render(true); toast(Z.length < N ? `Seulement ${Z.length} joueur(s) disponible(s)` : rest.length ? `${N} joueurs, dont ${rest.length} sur une autre plateforme` : `${N} joueurs proposés`);
  },
  edrot() { const K = C.slotsOf(ed).map(s => s.k), m = K.map(k => [ed.slots[k].m || "", ed.slots[k].p || ""]); K.forEach((k, n) => [ed.slots[k].m, ed.slots[k].p] = m[(n + K.length - 1) % K.length]); render(true); },
  edsave() {
    const e = clean(); if (!e.p || !e.t1 || !e.t2) return toast("Plateforme et noms des deux matchs à remplir"); if ([...e.o1, ...e.o2].some(x => !(x > 1))) return toast("Entre les six cotes");
    if (warns(e).some(w => w[1].startsWith("Joueur en double"))) return toast("Un joueur est en double");
    ed = null; if (e.id) { const { id, ...d } = e, base = op(id); openOp = id; patchOp(base, d); } else add("entries", { ...e, k: "op", c: "bet", res: null, amt: 0, st: "att" }).then(id => { openOp = id || null; render(true); }); render(true);
  },
  async out() { subs.forEach(u => u()); subs = []; const o = store; store = null; for (const k in S) S[k] = []; page = "pilotage"; openOp = imp = ed = null; gate(); if (!o.demo) await o.logout().catch(() => { }); },
  async old() {
    let T; try { T = await store.oldTeams(); } catch (e) { return fail(e); }
    const have = new Set(S.entries.map(e => e.id)), L = Object.entries(T);
    dlg(`<h2>Anciennes données</h2>` + (L.length ? `<p class="mut">Les données d'origine sont copiées, pas supprimées.</p>` + L.map(([k, ids]) => `<div class="li"><span class="g"><b>${esc(k)}</b><small>${ids.length} ligne(s)</small></span>${ids.every(i => have.has(i)) ? tag("Repris", "ok") : `<button class="b sm" data-old="${esc(k)}">Reprendre</button>`}</div>`).join("") : none("Aucune donnée sous un ancien code.")));
    $$("[data-old]").forEach(b => b.onclick = async () => {
      b.disabled = true; try {
        const D = await store.readTeam(b.dataset.old), J = [];
        for (const c of TEAM) for (const { id, ...d } of D[c]) if (!S[c].some(x => x.id === id || (c !== "entries" && C.key(x.name) === C.key(d.name)))) J.push(store.put(c, id, d));
        await Promise.all(J); $("#dlg").close(); toast(J.length + " élément(s) repris");
      } catch (e) { $("#dlg").close(); fail(e); }
    });
  }
};
document.addEventListener("click", ev => { const b = ev.target.closest("[data-a]"); if (!b) return; const [a, ...x] = b.dataset.a.split(":"); A[a]?.(...x); });
document.addEventListener("input", ev => { if (imp) { if (ev.target.id === "it") calcImp(); const [f, id] = (ev.target.dataset.i || "").split(":"), l = id && imp.L.find(x => x.id === id); if (l) { l[f] = ev.target.value; if (f === "kind") { l.x = ""; $("#x" + id).innerHTML = xSel(l); calcImp(); } } } const i = ev.target.dataset.e; if (i && ed) { edSet(i, ev.target.value); calcEd(); } });
document.addEventListener("change", ev => {
  const t = ev.target;
  if (t.dataset.to) patch("entries", t.dataset.to, { to: t.value.trim() });
  if (t.dataset.for) { const e = en(t.dataset.for), [a, ...b] = t.value.split(":"), to = $(`[data-to="${e.id}"]`)?.value.trim() || e.to || ""; if (a === "m" || !a) patch("entries", e.id, { m: b.join(":") }); else attach({ ...e, to }, a, b[0]); }
  if (t.dataset.acc) run(store.merge("members", t.dataset.acc, { acc: { [t.dataset.p]: t.value } }));
  if (t.id === "eg" && ed) { const g = en(t.value); ed.m = g?.n || ""; if (g) { for (const k in ed.slots) if (+k > 8) delete ed.slots[k]; const x = extraC(Math.max(0, g.ms.length - 9)); for (let k = 0; k < Math.max(9, g.ms.length); k++) ed.slots[k] = { ...(k < 9 ? ed.slots[k] : { c: x[k - 9] }), m: g.ms[k] || "", p: bestP(g.ms[k]) }; } render(true); }
  if (ed && t.dataset.r != null) { if (t.dataset.e === "p" && !ed.id) Object.assign(ed, offerOf(ed.p)); const f = t.dataset.e, q = f.match(/^slots\.(\d+)\.m$/); if (q) ed.slots[q[1]].p = bestP(t.value); render(true); $(`[data-e="${f}"]`)?.focus({ preventScroll: true }); }
});

/* ---------- affichage ---------- */
const NAV = [["pilotage", "Pilotage", "M3 12l9-8 9 8M6 10v10h12V10"], ["paris", "Paris", "M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16"], ["banques", "Banques", "M3 9l9-5 9 5zM5 20h14M7 12v5M12 12v5M17 12v5"], ["caisse", "Caisse", "M3 7h18v12H3zM16 13h2M3 7l12-4v4"], ["dettes", "Dettes", "M4 8h14l-4-4M20 16H6l4 4"], ["equipe", "Équipe", "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 6M18 14.5a6.5 6.5 0 013.5 5.5"]];
function render(force) {
  if (!store || ((ed || imp) && !force)) return;
  const f = document.activeElement?.dataset?.a;
  $("#gate").hidden = true; $("#app").hidden = false;
  const n = todos().filter(t => t.c === "bad").length;
  $("#nav").innerHTML = NAV.map(([k, t, d]) => `<button class="${k === page ? "on" : ""}" data-a="go:${k}"${k === page ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>${t}${k === "pilotage" && n ? `<i aria-label="${n} urgent">${n}</i>` : ""}</button>`).join("");
  $("#view").innerHTML = P[page]();
  if (ed) calcEd(); if (imp) calcImp(); if ($("#chart")) chart();
  const on = $(".seg .on"); if (on) on.parentNode.scrollLeft = on.offsetLeft - 60;
  if (f && !force) $$("[data-a]").find(b => b.dataset.a === f)?.focus({ preventScroll: true });
}
function chart() {
  const L = C.ledger(S).filter(x => x.d), by = new Map(); let b = 0; for (const x of L) by.set(x.d, b = C.r2(b + x.v)); const P0 = [...by], el = $("#chart"); if (!P0.length) return;
  const today = C.day(); if (P0.at(-1)[0] < today) P0.push([today, b]);
  const W = el.clientWidth, H = 190, l = 58, B = 24, T = 30, t = d => +new Date(d), a = t(P0[0][0]), z = Math.max(t(P0.at(-1)[0]), a + 864e5), lo = Math.min(0, ...P0.map(p => p[1])), hi = Math.max(1, ...P0.map(p => p[1])), st = [1, 2, 2.5, 5, 10].map(m => m * 10 ** Math.floor(Math.log10((hi - lo) / 3))).find(s => (hi - lo) / s <= 4) || 1;
  const X = d => l + (t(d) - a) / (z - a) * (W - l - 8), Y = v => T + (hi - v) / (hi - lo) * (H - T - B), ti = []; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) ti.push(v);
  el.innerHTML = `<svg role="img" aria-label="Solde de caisse, ${eur(b)} aujourd'hui">${ti.map(v => `<line x1="${l}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${l - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="var(--mut)">${Math.round(v).toLocaleString("fr-FR")} €</text>`).join("")}<text x="${l}" y="${H - 4}" font-size="12" fill="var(--mut)">${fd(P0[0][0])}</text><text x="${W}" y="${H - 4}" text-anchor="end" font-size="12" fill="var(--mut)">${fd(P0.at(-1)[0])}</text>
  <path d="M${P0.map((p, i) => (i ? `H${X(p[0])}V` : `${X(p[0])},`) + Y(p[1])).join("")}" fill="none" stroke="var(--ac)" stroke-width="2"/><g id="cx" visibility="hidden"><line y1="${T}" y2="${H - B}" stroke="var(--mut)"/><circle r="4.5" fill="var(--ac)" stroke="var(--bg)" stroke-width="2"/></g></svg><div id="tip" hidden></div>`;
  const tip = $("#tip"), g = $("#cx"), mv = e => { const x = e.clientX - el.getBoundingClientRect().left, p = P0.reduce((m, q) => Math.abs(X(q[0]) - x) < Math.abs(X(m[0]) - x) ? q : m), px = X(p[0]); g.setAttribute("visibility", "visible"); g.setAttribute("transform", `translate(${px})`); $("circle", g).setAttribute("cy", Y(p[1])); tip.hidden = false; tip.textContent = `${fd(p[0])} : ${eur(p[1])}`; tip.style.left = Math.min(Math.max(0, px - tip.offsetWidth / 2), W - tip.offsetWidth) + "px"; };
  el.onpointermove = el.onpointerdown = mv; el.onpointerleave = () => { tip.hidden = true; g.setAttribute("visibility", "hidden"); };
}
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => $("#chart") && chart(), 120); });

/* ---------- démarrage ---------- */
const gerr = t => $("#gerr").textContent = t;
const AUTH = { "auth/invalid-credential": "E-mail ou mot de passe incorrect.", "auth/wrong-password": "E-mail ou mot de passe incorrect.", "auth/user-not-found": "E-mail ou mot de passe incorrect.", "auth/invalid-email": "Adresse e-mail non valide.", "auth/too-many-requests": "Trop d'essais : attends quelques minutes.", "auth/operation-not-allowed": "La connexion par e-mail n'est pas activée dans Firebase.", "auth/network-request-failed": "Pas de connexion internet." };
const authErr = e => gerr(AUTH[e.code] || "Connexion impossible : " + (e.code || e.message));
function gate() { $("#app").hidden = true; $("#gate").hidden = false; gerr(""); }
const status = (t, e) => { $("#state").className = e ? "err" : ""; $("#state").textContent = t; };
let fbs; const firebase = () => fbs ||= firebaseStore().catch(e => { fbs = null; throw e; });
function enter(s) {
  store = s; subs.forEach(u => u()); const cols = [...TEAM, ...SHARED], got = new Set();
  status(store.demo ? "Démo : données fictives, rien n'est enregistré." : "Connexion…");
  subs = cols.map(c => store.listen(c, (k, rows) => { S[k] = rows; got.add(k); if (got.size === cols.length) { if (!store.demo) status("Données à jour"); render(); } }, fail));
  if (!store.demo) render();
}
$("#gf").onsubmit = async ev => {
  ev.preventDefault(); const m = $("#mail").value.trim(), p = $("#pw").value; if (!m || !p) return gerr("Entre ton e-mail et ton mot de passe.");
  gerr("Connexion…"); try { const s = await firebase(); me = await s.login(m, p); $("#pw").value = ""; gerr(""); enter(s); } catch (e) { authErr(e); }
};
$("#g-reset").onclick = async () => { const m = $("#mail").value.trim(); if (!m) return gerr("Entre d'abord ton e-mail."); try { await (await firebase()).reset(m); gerr("Si ce compte existe, un e-mail vient d'être envoyé pour choisir un nouveau mot de passe."); } catch (e) { authErr(e); } };
$("#g-demo").onclick = () => enter(demoStore());
const h = location.hash.slice(1); if (P[h]) page = h;
if (DEMO) enter(demoStore()); else {
  gate(); gerr("Connexion…"); firebase().then(async s => { me = await s.user(); gerr(""); if (me && !store) enter(s); }).catch(authErr);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => { });
}
