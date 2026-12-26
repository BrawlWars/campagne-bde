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
const KC = "bde-team-code", KA = "bde-admin", KM = "bde-me";
const ls = { get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { } } };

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
let store, code = ls.get(KC), subs = [], page = "pilotage", sub = "", openOp = null, ed = null, imp = null, limited = false, admin = null, me = ls.get(KM);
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
const bonusUsed = (n, p, skip) => S.entries.some(e => e.k === "op" && e.id !== skip && e.p === p && e.bt === "refund" && e.res !== "void" && C.filled(e).some(s => C.key(s.m) === C.key(n)));
const STAGE = { prep: ["À placer", "warn"], live: ["En jeu", "ac"], result: ["Résultat à saisir", "bad"], back: ["Retours à récupérer", "warn"], done: ["Clôturée", "ok"] };
const BT = { none: "Sans bonus", refund: "Pari remboursé", freebet: "Mise en freebet" };

/* ---------- écriture ---------- */
const fail = e => { const p = $("#state"); p.className = "err"; p.textContent = e.code === "permission-denied" ? "Firebase a refusé l'accès : vérifie les règles Firestore." : "Erreur : " + (e.code || e.message); toast("Modification non enregistrée"); };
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
/* Modifie une opération et tient à jour amt/st, lus par la vue admin et Google Sheets */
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
  const ms = () => $$("input:checked", d).map(x => x.value), up = () => { $("#gc").textContent = `${ms().length} sur 9 joueurs`; $("#gs").disabled = !ms().length || ms().length > 9; };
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
const IMP = { members: ["Membres", "Prénom"], rev: ["Revenus", "Date, Prénom, Catégorie, Montant, Note"], buy: ["Achats", "Date, Qui a payé, Type, Quantité, Montant, Note"], bank: ["Parrainages", "Date, Filleul, Parrain, Banque, Prime"] };
function fImport() {
  form("Coller depuis Excel", [{ id: "t", l: "Quoi", opts: Object.entries(IMP).map(([k, v]) => [k, `${v[0]} : ${v[1]}`]), v: "rev" }, { id: "x", l: "Lignes copiées", type: "area", ph: "Copie les cellules dans Excel, puis colle ici", req: 1, h: "Garde l'ordre des colonnes indiqué. Une ligne de titres est ignorée." }, { id: "ok", type: "check", l: "Les revenus et parrainages sont déjà reçus en caisse" }], o => {
    const dt = s => { const m = String(s || "").match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/); return m ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : /^\d{4}-\d\d-\d\d$/.test(s) ? s : ""; };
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
    if (/\.json$/i.test(file.name)) o = JSON.parse(t);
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
function calcImp() {
  const open = imp.cfg ? (imp.cfg.open || 0) - (+cfg().open || 0) : 0, on = imp.L.filter(l => l.kind !== "skip"), after = C.r2(C.total(C.ledger(S)) + open + on.reduce((a, l) => a + l.v, 0)), T = C.num($("#it").value), gap = isNaN(T) ? null : C.r2(T - after);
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
  const I = imp, old = cfg(), ts = Date.now(), jobs = I.L.map((l, i) => {
    const b = { d: l.day, m: l.m.trim(), n: l.n || l.t, by: me, ts: new Date(l.d).getTime() || ts + i }, a = Math.abs(l.v), who = b.m || "À préciser";
    if (l.kind === "buy") return ["purchases", l.id, l.v < 0 ? { ...b, m: who, t: l.x, q: 1, amt: a, pay: "caisse", remb: false } : { ...b, m: who, t: l.x, q: 1, amt: -a, pay: "caisse", remb: false }];
    return ["entries", l.id, l.kind === "rev" ? { ...b, m: who, c: "x:" + l.x, p: "", amt: l.v, st: "recu", recd: l.day } : l.kind === "bank" ? { ...b, m: who, c: "bank", p: l.x, amt: l.v, step: "done", st: "recu", recd: l.day } : { ...b, k: l.kind, v: l.v }];
  });
  if (I.cfg) { const { id, ...o } = old; jobs.push(["entries", "cfg", { ...o, ...I.cfg, k: "cfg", ts: 1, by: me }]); }
  imp = null; page = "pilotage";
  try { await Promise.all(jobs.map(([c, id, d]) => store.put(c, id, d))); toast(`${I.L.length} ligne(s) importée(s)`); } catch (e) { fail(e); }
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
    const f = C.filled(o), s = C.opState(o), lab = `${o.p}, ${o.m || "sans groupe"}`, go = `op:${o.id}`;
    if (s.stage === "result") push("0", "Saisir le résultat", `${lab} : ${o.t1} et ${o.t2}`, go, "bad", "Résultat");
    if (s.stage === "prep") {
      const av = f.filter(x => C.cost(o, x) && !x.av && !x.pl), pl = f.filter(x => !x.pl);
      if (f.length < 9) push(o.dt, `${9 - f.length} combinaison(s) sans joueur`, lab, go, "bad", fdt(o.dt));
      if (av.length) push(o.dt, `Envoyer ${eur(av.reduce((a, x) => a + C.cost(o, x), 0))} à ${av.length} joueur(s)`, lab + " : " + av.map(x => x.m).join(", "), go, "warn", fdt(o.dt));
      if (pl.length) push(o.dt, `${pl.length} pari(s) à placer`, lab + " : " + pl.map(x => x.m).join(", "), go, "warn", fdt(o.dt));
    }
  }
  for (const d of C.debts(S)) if (Math.abs(d.v) >= .01) push(d.v > 0 ? "5" : "6", d.v > 0 ? `Récupérer ${eur(d.v)} auprès de ${d.m}` : `Rembourser ${eur(-d.v)} à ${d.m}`, uniq(d.lines.map(l => l.t)).join(", "), "go:dettes");
  const fg = {}; for (const f of C.freebets(S.entries, t)) if (f.exp && f.exp <= soon) (fg[f.p + f.exp] ||= []).push(f);
  for (const L of Object.values(fg)) push(L[0].exp, `${eur(L.reduce((a, f) => a + f.v, 0))} de freebets ${L[0].p} ${L[0].late ? "expirés" : "à utiliser"}`, uniq(L.map(f => f.m)).join(", "), "go:paris:freebets", L[0].late ? "bad" : "warn", fd(L[0].exp));
  for (const b of banks()) if (b.dl && b.dl <= soon && !["cond", "paid", "done"].includes(C.stepOf(b))) push(b.dl, `Conditions ${b.p} à remplir`, b.m + (b.n ? " : " + b.n : ""), `bank:${b.id}`, b.dl < t ? "bad" : "warn", fd(b.dl));
  const lo = C.loose(S.entries); if (lo.length) push("1", `${lo.length} virement(s) de paris à rattacher`, `${eur(Math.abs(C.total(lo)))} sans joueur ni opération. Crée l'opération, puis « Rattacher les virements ».`, "go:paris", "warn");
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
  if (t === "groupes") { const G = S.entries.filter(e => e.k === "grp"); return H + sec("Groupes de 9", G.length ? G.map(g => `<button class="li" data-a="grp:${g.id}"><span class="g"><b>${esc(g.n)}</b><small>${esc(g.ms.join(", "))}</small></span>${tag(g.ms.length + " sur 9", g.ms.length === 9 ? "ok" : "warn")}</button>`).join("") : none("Crée un groupe pour répartir les combinaisons en un clic."), btn("grp:", "Nouveau groupe", "sm")); }
  if (t === "comptes") {
    const pl = names("platforms"), M = [...S.members].sort((a, b) => a.name.localeCompare(b.name, "fr"));
    return H + sec("Qui a un compte où", M.length ? `<p class="mut" style="padding:10px 0">Chacun joue sur son propre compte. « Bonus utilisé » apparaît dès que le joueur est placé dans une opération avec pari remboursé.</p><div class="scroll"><table><tr><th class="name">Joueur</th>${pl.map(p => `<th>${esc(p)}</th>`).join("")}</tr>${M.map(m => `<tr><td class="name"><b>${esc(m.name)}</b></td>${pl.map(p => `<td>${bonusUsed(m.name, p) ? tag("Bonus utilisé", "ac") : `<select data-acc="${m.id}" data-p="${esc(p)}" aria-label="${esc(m.name + ", " + p)}">${opt([["", "Pas de compte"], ["open", "À vérifier"], ["ok", "Vérifié"], ["used", "Bonus utilisé"]], m.acc?.[p] || "")}</select>`}</td>`).join("")}</tr>`).join("")}</table></div>` : none("Ajoute les membres dans Équipe."));
  }
  if (t === "bilan") {
    const O = ops().filter(o => C.resK(o) !== null), sum = f => { const r = {}; O.forEach(o => { const s = C.opState(o); (r[f(o)] ||= { n: 0, v: 0 }).n++; r[f(o)].v += s.net; }); return Object.entries(r).sort((a, b) => b[1].v - a[1].v); };
    const tb = f => `<table><tr><th></th><th>Opérations</th><th>Bilan</th></tr>${sum(f).map(([k, x]) => `<tr><td>${esc(k)}</td><td>${x.n}</td><td>${sg(x.v)}</td></tr>`).join("")}</table>`, old = revs().filter(e => e.c === "bet");
    return H + (O.length ? sec("Par plateforme", tb(o => o.p)) + sec("Par type de mise", tb(o => BT[o.bt])) + sec("Par groupe", tb(o => o.m || "Sans groupe")) : none("Le bilan se remplit quand un résultat est saisi.")) + (old.length ? sec("Anciennes saisies", old.map(revLine).join("")) : "");
  }
  const O = ops(), line = o => { const s = C.opState(o), [l, c] = STAGE[s.stage]; return `<button class="li" data-a="op:${o.id}"><span class="g"><b>${esc(o.t1)} et ${esc(o.t2)}</b><small>${esc(o.p)}, ${esc(o.m || "sans groupe")}, ${BT[o.bt].toLowerCase()}, ${fdt(o.dt)}</small></span>${tag(l, c)}${C.resK(o) !== null ? sg(s.net) : `<span class="v">${eur(C.filled(o).reduce((a, x) => a + C.cost(o, x), 0))}</span>`}</button>`; };
  const lo = C.loose(S.entries), A = O.filter(o => C.opState(o).stage !== "done"), Z = O.filter(o => C.opState(o).stage === "done");
  return H + sec("En cours", A.length ? A.map(line).join("") : none("Aucune opération en cours.")) + (Z.length ? sec("Clôturées", Z.map(line).join("")) : "") + (lo.length ? sec("Virements à rattacher", lo.map(e => `<div class="li"><span class="g"><b>${fd(e.d)}</b><small>${esc(e.m || "joueur non précisé")}${e.n ? ", " + esc(e.n) : ""}</small></span>${sg(e.v)}</div>`).join("")) : "");
};
/* Associe les virements importés aux joueurs : même montant, et même prénom si le virement en porte un */
function links(o) {
  const L = C.loose(S.entries), d = {}, settled = C.resK(o) !== null, take = (v, m) => { const ok = e => Math.abs(e.v - v) < .005, i = [L.findIndex(e => ok(e) && e.m && C.key(e.m) === C.key(m)), L.findIndex(e => ok(e) && !e.m)].find(x => x >= 0); return i == null ? null : L.splice(i, 1)[0]; };
  for (const s of C.filled(o)) {
    const c = C.cost(o, s), a = c && !s.av && take(-c, s.m); if (a) Object.assign(d, { [`slots.${s.k}.av`]: true, [`slots.${s.k}.avd`]: a.d, [`slots.${s.k}.advId`]: a.id });
    const z = C.slotState(o, s).due, b = settled && s.av && z > 0 && !+s.bk && take(z, s.m); if (b) Object.assign(d, { [`slots.${s.k}.bk`]: b.v, [`slots.${s.k}.bkd`]: b.d, [`slots.${s.k}.retId`]: b.id });
  }
  return d;
}
function opView(o) {
  const r = C.resK(o), s = C.opState(o), F = C.forecast(o, conv()), [l, c] = STAGE[s.stage], A = C.slotsOf(o), [h1, h2] = [o.o1, o.o2];
  const cell = x => { const p = C.payout(o, x, x.k); return x.m && x.s ? `<div class="c ${r === x.k ? "win" : ""}"><b>${esc(x.m)}</b><span>${eur(x.s)} à ${String(x.o).replace(".", ",")}</span><span>${r === x.k ? "Touche " + eur(p.cash) : r === null ? "Liste " + sg(F.rows[x.k].est) : ""}</span></div>` : `<div class="c no">Non couverte</div>`; };
  const fbx = o.bt === "refund" && o.rc === "fb";
  return `<button class="link" data-a="back">Toutes les opérations</button>` + hd(`${esc(o.t1)} et ${esc(o.t2)}`, btn("msg:" + o.id, "Copier les consignes") + (r === null ? btn("edop:" + o.id, "Modifier") : "") + btn("dup:" + o.id, "Dupliquer") + btn("delop:" + o.id, "Supprimer", "del")) +
    `<p>${esc(o.p)}, ${esc(o.m || "sans groupe")}, ${fdt(o.dt)} ${tag(l, c)} ${tag(BT[o.bt] + (o.bt === "refund" ? ` en ${o.rc === "cash" ? "cash" : "freebets"}, ${eur(o.rm)} max` : ""))}</p>
    <div class="sum">${r === null ? `<div><small>Argent engagé</small><b>${eur(F.out)}</b></div><div><small>Pire cas</small><b>${sg(F.min)}</b></div><div><small>Meilleur cas</small><b>${sg(F.max)}</b></div>` : `<div><small>Bilan en cash</small><b>${sg(s.net)}</b></div>${s.fb ? `<div><small>Freebets gagnés</small><b>${eur(s.fb)}</b></div>` : ""}<div><small>Reste à récupérer</small><b>${eur(A.reduce((a, x) => a + (x.m ? Math.max(0, C.slotState(o, x).debt) : 0), 0))}</b></div>`}</div>${r === null && fbx ? `<p class="mut">En cash seul : de ${eur(Math.min(...F.rows.map(x => x.cash)))} à ${eur(Math.max(...F.rows.map(x => x.cash)))}. Freebets comptés à ${Math.round(conv() * 100)} % de leur montant.</p>` : ""}` +
    sec("Les 9 combinaisons", `<div class="grid"><div class="h"></div>${C.L3.map((x, j) => `<div class="h">${x}<small>${esc(o.t2)}<br>cote ${String(h2[j]).replace(".", ",")}</small></div>`).join("")}${C.L3.map((x, i) => `<div class="h rh">${x}<small>${esc(o.t1)}<br>${String(h1[i]).replace(".", ",")}</small></div>` + [0, 1, 2].map(j => cell(A[i * 3 + j])).join("")).join("")}</div>`) +
    sec("Résultat", `<div class="fs"><label>${esc(o.t1)}<select id="r1">${opt([["0", "1"], ["1", "N"], ["2", "2"]], Array.isArray(o.res) ? o.res[0] : "", "Choisir…")}</select></label><label>${esc(o.t2)}<select id="r2">${opt([["0", "1"], ["1", "N"], ["2", "2"]], Array.isArray(o.res) ? o.res[1] : "", "Choisir…")}</select></label></div><div class="acts">${btn("res:" + o.id, "Valider le résultat", "pri")}${r === null ? btn("void:" + o.id, "Opération annulée") : btn("unres:" + o.id, "Effacer le résultat")}</div>${o.res === "void" ? `<p class="note">Opération annulée : les mises sont à récupérer.</p>` : ""}`) +
    sec("Suivi par joueur", A.filter(x => x.m && x.s).map(x => {
      const z = C.slotState(o, x), b = Math.abs(z.debt) < .005, ck = (a, t, on, dis) => `<button class="ck ${on ? "on" : ""}" data-a="${a}:${o.id}:${x.k}" aria-pressed="${!!on}"${dis ? " disabled" : ""}>${t}</button>`;
      return `<div class="li"><span class="g"><b>${esc(x.m)}</b><small>${C.L3[x.i]} et ${C.L3[x.j]}, ${eur(x.s)}${o.bt === "freebet" ? " de freebet" : ""}${r !== null && z.due > 0 ? `, à rendre ${eur(z.due)}` : ""}${z.fb ? `, gagne ${eur(z.fb)} de freebets` : ""}</small></span><span class="steps">${C.cost(o, x) ? ck("av", "Avancé", x.av) : ""}${ck("pl", "Placé", x.pl)}${r !== null && (z.due > 0 || +x.bk) ? ck("bk", b ? "Rendu" : "À rendre", b) : ""}</span></div>`;
    }).join("") || none("Aucun joueur."), `<span class="acts">${Object.keys(links(o)).length ? btn("link:" + o.id, "Rattacher les virements", "sm pri") : ""}${o.bt !== "freebet" ? btn("allav:" + o.id, "Tout avancé", "sm") : ""}${btn("allpl:" + o.id, "Tout placé", "sm")}${r !== null ? btn("allbk:" + o.id, "Tout rendu", "sm") : ""}</span>`);
}

/* ---------- éditeur d'opération ---------- */
function openEditor(o) {
  ed = o ? structuredClone(o) : { p: "", m: "", t1: "", t2: "", dt: "", o1: ["", "", ""], o2: ["", "", ""], bt: "refund", rc: "fb", rp: 100, rm: 100, fx: 7, slots: {}, max: 100 };
  ed.slots ||= {}; for (let k = 0; k < 9; k++) ed.slots[k] ||= {}; ed.max ||= Math.max(...C.slotsOf(ed).map(s => s.s)) || 100;
  page = "paris"; openOp = null; render(true); scrollTo(0, 0);
}
function editor() {
  const n = v => esc(String(v ?? "").replace(".", ",")), I = (id, v, l) => `<label>${l}<input data-e="${id}" inputmode="decimal" value="${n(v)}"></label>`, G = S.entries.filter(e => e.k === "grp");
  const M = (x, t) => `<div class="match"><label class="w">Match ${x}<input data-e="t${x}" value="${esc(ed["t" + x])}" placeholder="Équipe A – Équipe B"></label>${C.L3.map((l, i) => I(`o${x}.${i}`, ed["o" + x][i], "Cote " + l)).join("")}</div>`;
  return `<button class="link" data-a="edx">Annuler</button>` + hd(ed.id ? "Modifier l'opération" : "Nouvelle opération", btn("edsave", "Enregistrer", "pri")) +
    `<div class="fs"><label>Plateforme<select data-e="p">${opt(names("platforms"), ed.p, "Choisir…")}</select></label><label>Coup d'envoi du premier match<input type="datetime-local" data-e="dt" value="${esc(ed.dt)}"></label><label>Type de mise<select data-e="bt">${opt(Object.entries(BT), ed.bt)}</select></label></div>
    <div class="fs" id="rf"><label>Remboursé en<select data-e="rc">${opt([["fb", "Freebets"], ["cash", "Cash"]], ed.rc)}</select></label><label>Dans quel cas<select data-e="rw">${opt([["", "Si le pari perd"], ["1", "Même s'il gagne"]], ed.rw ? "1" : "")}</select></label>${I("rp", ed.rp, "Part remboursée (%)")}${I("rm", ed.rm, "Plafond (€)")}<label id="fxl">Freebets valables (jours)<input data-e="fx" inputmode="numeric" value="${n(ed.fx)}"></label></div>
    <div class="two" style="gap:12px">${M(1)}${M(2)}</div>
    <div class="fs" style="align-items:end"><label>Groupe<select id="eg">${opt(G.map(g => [g.id, g.n]), G.find(g => g.n === ed.m)?.id, "Sans groupe")}</select></label>${I("max", ed.max, "Mise maximale par joueur (€)")}</div>
    <div class="acts">${btn("edbal", "Équilibrer les mises", "pri")}${btn("edeq", "Mises égales")}${btn("edauto", "Proposer des joueurs")}${btn("edrot", "Décaler les joueurs")}</div>
    <div class="sum" id="es"></div><div id="ew"></div>
    <div class="er hh"><span>Issue</span><span>Joueur</span><span>Mise (€)</span><span>Cote</span><span class="o">Bilan liste</span></div>
    ${C.slotsOf(ed).map(s => `<div class="er"><b class="cb">${C.L3[s.i]} et ${C.L3[s.j]}</b><select class="pl" data-e="slots.${s.k}.m" aria-label="Joueur">${opt(uniq([...players(), s.m]), s.m, "Joueur…")}</select><input data-e="slots.${s.k}.s" inputmode="decimal" aria-label="Mise" value="${n(ed.slots[s.k].s)}"><input data-e="slots.${s.k}.o" inputmode="decimal" aria-label="Cote" value="${n(ed.slots[s.k].o)}"><span class="o" id="eo${s.k}"></span></div>`).join("")}
    <p class="mut" style="margin-top:12px">La cote d'une combinaison est le produit des deux cotes. Corrige-la si la plateforme affiche autre chose.</p>`;
}
const clean = () => { const e = structuredClone(ed), z = v => C.num(v) || 0; e.o1 = e.o1.map(z); e.o2 = e.o2.map(z); for (const k of ["rp", "rm", "fx"]) e[k] = z(e[k]); e.rw = !!e.rw; for (const k in e.slots) { const s = e.slots[k]; s.s = z(s.s); if (z(s.o) > 1) s.o = z(s.o); else delete s.o; if (!s.m) s.m = ""; } delete e.max; return e; };
function warns(e) {
  const W = [], f = C.filled(e), dup = f.map(s => s.m).filter((m, i, a) => a.findIndex(x => C.key(x) === C.key(m)) < i), cash = C.total(C.ledger(S));
  if ([...e.o1, ...e.o2].some(x => !(x > 1))) W.push(["bad", "Entre les six cotes (supérieures à 1)."]);
  if (dup.length) W.push(["bad", `Joueur en double : ${uniq(dup).join(", ")}. Le bonus ne vaut que pour un pari.`]);
  if (f.length < 9) W.push(["bad", `${9 - f.length} combinaison(s) non couverte(s) : si l'une sort, personne ne gagne.`]);
  if (e.bt === "refund") {
    const u = f.filter(s => bonusUsed(s.m, e.p, e.id) || member(s.m)?.acc?.[e.p] === "used"); if (u.length) W.push(["bad", `Bonus ${e.p} déjà utilisé : ${u.map(s => s.m).join(", ")}.`]);
    const h = f.filter(s => e.rm && s.s * e.rp / 100 > e.rm); if (h.length) W.push(["warn", `Mise au-dessus du plafond remboursé : ${h.map(s => s.m).join(", ")}.`]);
  }
  if (e.p) { const v = f.filter(s => !["ok", "used"].includes(member(s.m)?.acc?.[e.p]) && !bonusUsed(s.m, e.p, e.id)); if (v.length) W.push(["warn", `Compte ${e.p} non vérifié : ${v.map(s => s.m).join(", ")}.`]); }
  if (e.bt === "freebet") { const F = C.freebets(S.entries.filter(x => x.id !== e.id)), k = f.filter(s => F.filter(x => !x.late && x.p === e.p && C.key(x.m) === C.key(s.m)).reduce((a, x) => a + x.v, 0) < s.s); if (k.length) W.push(["warn", `Freebet insuffisant : ${k.map(s => s.m).join(", ")}.`]); }
  const need = f.filter(s => !s.av).reduce((a, s) => a + C.cost(e, s), 0); if (need > cash) W.push(["bad", `Il faut avancer ${eur(need)} et la caisse contient ${eur(cash)}.`]);
  return W;
}
function calcEd() {
  const e = clean(), ok = [...e.o1, ...e.o2].every(x => x > 1), F = C.forecast(e, conv());
  $("#rf").hidden = e.bt !== "refund"; $("#fxl").hidden = e.rc !== "fb";
  C.slotsOf(e).forEach(s => { const i = $(`[data-e="slots.${s.k}.o"]`); i.placeholder = ok ? String(C.r2(e.o1[s.i] * e.o2[s.j])).replace(".", ",") : ""; $("#eo" + s.k).innerHTML = ok && C.filled(e).length ? sg(F.rows[s.k].est) : ""; });
  $("#es").innerHTML = ok && C.filled(e).length ? `<div><small>À avancer</small><b>${eur(F.out)}</b></div><div><small>Pire cas</small><b>${sg(F.min)}</b></div><div><small>Meilleur cas</small><b>${sg(F.max)}</b></div><div><small>Moyenne selon les cotes</small><b>${sg(F.avg)}</b></div>` : "";
  const cs = F.rows.map(x => x.cash), fbn = e.bt === "refund" && e.rc === "fb" && ok && C.filled(e).length ? `<p class="note">En cash seul : de ${eur(Math.min(...cs))} à ${eur(Math.max(...cs))}. Le reste du bilan vient des freebets, comptés à ${Math.round(conv() * 100)} % de leur montant.</p>` : "";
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
  return hd("Équipe et réglages", btn("file", "Importer un relevé") + btn("import", "Coller depuis Excel") + btn("cfg", "Caisse et budgets", "pri")) + `<div class="two"><div>` +
    sec(`Membres (${M.length})`, M.length ? M.map(m => `<div class="li"><span class="g"><b>${esc(m.name)}</b></span><button class="b sm del" data-a="del:members:${m.id}">Supprimer</button></div>`).join("") : none("Ajoute les prénoms, séparés par des virgules."), btn("item:members", "Ajouter", "sm")) + `</div><div>` +
    list("Plateformes", "platforms") + list("Banques", "banks") + list("Catégories de revenus", "categories") + list("Types d'achat", "buyTypes") + sec("Cet appareil", `<p class="mut" style="padding:10px 0">${store.demo ? "Données fictives : rien n'est enregistré." : "Les données sont partagées avec tous ceux qui ont le code d'équipe."}</p>${DEMO ? "" : btn("out", store.demo ? "Quitter la démo" : "Changer de code")}`) + `</div></div>`;
};
P.achats = () => hd("Achats", btn("buy", "Nouvel achat", "pri") + btn("out", "Retour")) + sec("Historique", S.purchases.map(p => `<div class="li"><span class="g"><b>${esc(p.t)}</b><small>${fd(p.d)}, ${esc(p.m)}</small></span><span class="v">${eur(p.amt)}</span></div>`).join("") || none("Aucun achat."));
P.admin = () => {
  const L = (admin || []).filter(e => !e.k || e.k === "op"), T = {}; L.forEach(e => { const o = T[e.team] ||= { r: 0, a: 0, n: 0 }; o.n++; e.st === "recu" ? o.r += +e.amt || 0 : o.a += +e.amt || 0; });
  return hd("Toutes les équipes", (SHEET.url ? btn("sheetall", "Envoyer vers Google Sheets") : "") + btn("admout", "Quitter l'admin")) + sec("Par équipe (lecture seule)", `<div class="scroll"><table><tr><th>Équipe</th><th>Reçu</th><th>À venir</th><th>Saisies</th></tr>${Object.entries(T).map(([k, o]) => `<tr><td>${esc(k)}</td><td>${eur(o.r)}</td><td>${eur(o.a)}</td><td>${o.n}</td></tr>`).join("")}</table></div>`) + sec("Historique", L.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 300).map(e => `<div class="li"><span class="g"><b>${esc(e.m)}</b><small>${esc(e.team)}, ${esc(catName(e.c))}${e.p ? ", " + esc(e.p) : ""}, ${fd(e.d)}</small></span><span class="v">${eur(e.amt)}</span></div>`).join("") || none("Aucune donnée."));
};

/* ---------- actions ---------- */
const op = id => S.entries.find(e => e.id === id), en = op, buy = id => S.purchases.find(p => p.id === id);
const tog = (id, k, d) => patchOp(op(id), Object.fromEntries(Object.entries(d).map(([a, v]) => [`slots.${k}.${a}`, v])));
const allSlots = (id, f) => { const o = op(id), d = {}; for (const s of C.filled(o)) for (const [a, v] of Object.entries(f(s, o) || {})) d[`slots.${s.k}.${a}`] = v; if (Object.keys(d).length) patchOp(o, d); };
const giveBack = (s, o) => { const z = C.slotState(o, s); return Math.abs(z.debt) < .005 ? null : z.due < 0 ? { av: true, avd: C.day(), bk: C.r2(z.due + C.cost(o, s)), bkd: C.day() } : { bk: z.due, bkd: C.day() }; };
function settle(l) {
  const r = l.ref, t = C.day();
  if (r.t === "debt") return patch("entries", r.id, { ok: true, okd: t });
  if (r.t === "buy") return patch("purchases", r.id, { remb: true, rembd: t });
  if (r.t === "bank") return patch("entries", r.id, { step: "done", st: "recu", recd: t });
  const o = op(r.id), s = C.slotsOf(o)[r.k]; return tog(r.id, r.k, C.resK(o) === null ? { av: true, avd: t } : giveBack(s, o));
}
const A = {
  close: () => $("#dlg").close(), go(p, s) { page = p; sub = s || ""; openOp = ed = imp = null; render(true); try { history.replaceState(null, "", "#" + p); } catch { } scrollTo(0, 0); },
  rev: id => fRev(id && en(id)), buy: id => fBuy(id && buy(id)), bank: id => fBank(id && en(id)), mv: id => fMv(id && en(id)), debt: id => fDebt(id && en(id)), grp: id => fGrp(id && en(id)), fb: fFb, cfg: fCfg, import: fImport, csv: exportCsv,
  file() { const i = document.createElement("input"); i.type = "file"; i.accept = ".csv,.json"; i.onchange = () => i.files[0] && readFile(i.files[0]); i.click(); },
  impx() { imp = null; render(true); }, impok: () => saveImp(), impfix() { imp.fix.forEach(l => { l.kind = "skip"; l.flag ||= "Peut-être refusée"; }); imp.target = $("#it").value; render(true); },
  undebt: id => patch("entries", id, { ok: false }), del, step: (id, s) => patch("entries", id, { step: s, st: C.STEPS.find(x => x[0] === s)[2], ...(s === "done" ? { recd: C.day() } : {}) }),
  payall: () => S.purchases.filter(p => !p.pay).forEach(p => patch("purchases", p.id, { pay: "caisse" })),
  item: k => form("Ajouter", [{ id: "x", l: "Un ou plusieurs noms, séparés par des virgules", req: 1 }], o => uniq(o.x.split(/[,;\n]+/).map(x => x.trim())).filter(x => !(k === "members" ? S.members.map(m => m.name) : names(k)).some(y => C.key(y) === C.key(x))).forEach(name => run(store.add(k, k === "members" ? { name, acc: {} } : { name })))),
  settle(m, j) { const d = C.debts(S).find(x => C.key(x.m) === m); if (!d) return; (j == null ? d.lines : [d.lines[j]]).reduce((p, l) => p.then(() => settle(l)), Promise.resolve()).then(() => toast("Réglé")); },
  op(id) { page = "paris"; openOp = id; ed = null; render(true); scrollTo(0, 0); }, back() { openOp = null; render(true); }, newop: () => openEditor(), edop: id => openEditor(op(id)),
  dup(id) { const o = structuredClone(op(id)); for (const k of ["id", "res", "resd", "ts", "by", "d", "amt", "st"]) delete o[k]; for (const k in o.slots) o.slots[k] = { m: o.slots[k].m, s: o.slots[k].s }; o.dt = ""; openEditor(o); },
  delop(id) { openOp = null; del("entries", id); },
  av: (id, k) => { const s = C.slotsOf(op(id))[k]; tog(id, k, { av: !s.av, avd: C.day() }); }, pl: (id, k) => { const s = C.slotsOf(op(id))[k]; tog(id, k, { pl: !s.pl }); },
  bk(id, k) { const o = op(id), s = C.slotsOf(o)[k]; if (Math.abs(C.slotState(o, s).debt) < .005) return tog(id, k, { bk: 0 }); const due = C.slotState(o, s).due; form("Retour de " + s.m, [{ id: "v", l: "Montant rendu au total (€)", type: "num", v: due, req: 1, h: "Attendu : " + eur(due) }], x => tog(id, k, { bk: x.v, bkd: C.day() })); },
  allav: id => allSlots(id, s => s.av ? null : { av: true, avd: C.day() }), allpl: id => allSlots(id, s => s.pl ? null : { pl: true }), allbk: id => allSlots(id, giveBack),
  res(id) { const a = $("#r1").value, b = $("#r2").value, o = op(id); if (a === "" || b === "") return toast("Choisis le résultat des deux matchs"); const np = C.filled(o).filter(s => !s.pl); patchOp(o, { res: [+a, +b], resd: C.day() }); if (np.length) toast(`${np.length} pari(s) non placé(s), comptés sans mise`); },
  link: id => { const d = links(op(id)); patchOp(op(id), d); toast("Virements rattachés"); },
  void: id => patchOp(op(id), { res: "void", resd: C.day() }), unres: id => patchOp(op(id), { res: null }),
  msg(id) { const o = op(id), n = v => String(v).replace(".", ","); copy(`${o.p}, ${fdt(o.dt)}\n${o.t1} + ${o.t2}\n${BT[o.bt]}. Pari combiné, à placer avant le coup d'envoi :\n\n` + C.filled(o).map(s => `${s.m} : ${C.L3[s.i]} (${o.t1}) et ${C.L3[s.j]} (${o.t2}), ${eur(s.s)}, cote ${n(s.o)}`).join("\n") + "\n\nSi la cote a bougé, préviens avant de valider."); },
  edx() { openOp = ed.id || null; ed = null; render(true); },
  edbal() { const e = clean(); if ([...e.o1, ...e.o2].some(x => !(x > 1))) return toast("Entre d'abord les six cotes"); C.balanced(e, C.num(ed.max) || 0, conv()).forEach((v, k) => ed.slots[k].s = v); render(true); },
  edeq() { for (let k = 0; k < 9; k++) ed.slots[k].s = C.num(ed.max) || 0; render(true); },
  edauto() {
    if (!ed.p) return toast("Choisis d'abord la plateforme"); const fb = C.freebets(S.entries);
    const L = players().filter(n => ed.bt === "freebet" ? fb.some(f => !f.late && f.p === ed.p && C.key(f.m) === C.key(n)) : member(n).acc?.[ed.p] === "ok" && (ed.bt !== "refund" || !bonusUsed(n, ed.p, ed.id)));
    for (let k = 0; k < 9; k++) ed.slots[k].m = L[k] || ""; render(true); toast(L.length < 9 ? `Seulement ${L.length} joueur(s) disponible(s) sur ${ed.p}` : "9 joueurs proposés");
  },
  edrot() { const m = Array.from({ length: 9 }, (_, k) => ed.slots[k].m || ""); for (let k = 0; k < 9; k++) ed.slots[k].m = m[(k + 8) % 9]; render(true); },
  edsave() {
    const e = clean(); if (!e.p || !e.t1 || !e.t2) return toast("Plateforme et noms des deux matchs à remplir"); if ([...e.o1, ...e.o2].some(x => !(x > 1))) return toast("Entre les six cotes");
    if (warns(e).some(w => w[1].startsWith("Joueur en double"))) return toast("Un joueur est en double");
    ed = null; if (e.id) { const { id, ...d } = e, base = op(id); openOp = id; patchOp(base, d); } else add("entries", { ...e, k: "op", c: "bet", res: null, amt: 0, st: "att" }).then(id => { openOp = id || null; render(true); }); render(true);
  },
  out() { subs.forEach(u => u()); subs = []; limited = false; if (!store.demo) { ls.set(KC, ""); code = ""; } store = null; for (const k in S) S[k] = []; page = "pilotage"; imp = ed = null; gate(); },
  admout() { run(store.adminOut()); ls.set(KA, ""); admin = null; A.out(); }, sheetall() { push({ action: "replaceAll", rows: admin.filter(e => !e.k || e.k === "op").map(row) }); toast("Envoyé"); }
};
document.addEventListener("click", ev => { const b = ev.target.closest("[data-a]"); if (!b) return; const [a, ...x] = b.dataset.a.split(":"); A[a]?.(...x); });
document.addEventListener("input", ev => { if (imp) { if (ev.target.id === "it") calcImp(); const [f, id] = (ev.target.dataset.i || "").split(":"), l = id && imp.L.find(x => x.id === id); if (l) { l[f] = ev.target.value; if (f === "kind") { l.x = ""; $("#x" + id).innerHTML = xSel(l); calcImp(); } } } const i = ev.target.dataset.e; if (i && ed) { edSet(i, ev.target.value); calcEd(); } });
document.addEventListener("change", ev => {
  const t = ev.target;
  if (t.dataset.acc) run(store.merge("members", t.dataset.acc, { acc: { [t.dataset.p]: t.value } }));
  if (t.id === "eg" && ed) { const g = en(t.value); ed.m = g?.n || ""; if (g) for (let k = 0; k < 9; k++) ed.slots[k].m = g.ms[k] || ""; render(true); }
});

/* ---------- affichage ---------- */
const NAV = [["pilotage", "Pilotage", "M3 12l9-8 9 8M6 10v10h12V10"], ["paris", "Paris", "M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16"], ["banques", "Banques", "M3 9l9-5 9 5zM5 20h14M7 12v5M12 12v5M17 12v5"], ["caisse", "Caisse", "M3 7h18v12H3zM16 13h2M3 7l12-4v4"], ["dettes", "Dettes", "M4 8h14l-4-4M20 16H6l4 4"], ["equipe", "Équipe", "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 6M18 14.5a6.5 6.5 0 013.5 5.5"]];
function render(force) {
  if (!store || ((ed || imp) && !force)) return;
  const f = document.activeElement?.dataset?.a, solo = limited || admin;
  $("#gate").hidden = true; $("#app").hidden = false; $("#nav").hidden = !!solo;
  const n = todos().filter(t => t.c === "bad").length;
  $("#nav").innerHTML = NAV.map(([k, t, d]) => `<button class="${k === page ? "on" : ""}" data-a="go:${k}"${k === page ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>${t}${k === "pilotage" && n ? `<i aria-label="${n} urgent">${n}</i>` : ""}</button>`).join("");
  $("#view").innerHTML = P[admin ? "admin" : limited ? "achats" : page]();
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
function gate() { $("#app").hidden = true; $("#gate").hidden = false; $("#me").value = me; $("#gerr").textContent = ""; }
const status = (t, e) => { $("#state").className = e ? "err" : ""; $("#state").textContent = t; };
async function connect(demo) {
  $("#gerr").textContent = demo ? "" : "Connexion…";
  try { if (!store || !!store.demo !== !!demo) store = demo ? demoStore() : await firebaseStore0(); } catch (e) { store = null; $("#gerr").textContent = "Connexion impossible : " + (e.code || e.message); return false; }
  $("#gerr").textContent = ""; return true;
}
let fbs; const firebaseStore0 = () => fbs ||= firebaseStore().catch(e => { fbs = null; throw e; });
function listenAll(cols) {
  subs.forEach(u => u()); const got = new Set(); store.setCode(code);
  status(store.demo ? "Démo : données fictives, rien n'est enregistré." : "Connexion…");
  subs = cols.map(c => store.listen(c, (k, rows) => { S[k] = rows; got.add(k); if (got.size === cols.length) { if (!store.demo) status("Données partagées en temps réel"); render(); } }, fail));
  if (!store.demo) render();
}
const enter = async demo => { if (await connect(demo)) { limited = false; listenAll([...TEAM, ...SHARED]); } };
$("#gf").onsubmit = ev => { ev.preventDefault(); const v = $("#code").value.trim(); if (v.length < 8) return $("#gerr").textContent = "8 caractères minimum."; code = v; me = $("#me").value.trim(); ls.set(KC, code); ls.set(KM, me); enter(); };
$("#g-demo").onclick = () => enter(true);
$("#g-buy").onclick = async () => { if (await connect()) { limited = true; listenAll(SHARED); } };
async function startAdmin(s) { if (!await connect()) return; try { if (s) await store.admin(s); ls.set(KA, "1"); admin = []; subs = [store.adminListen(r => { admin = r; status("Vue admin, en temps réel"); render(); }, fail)]; render(); } catch { gate(); $("#gerr").textContent = "Code admin refusé."; } }
$("#g-adm").onclick = () => form("Accès admin", [{ id: "s", l: "Code admin", type: "password", req: 1 }], o => { startAdmin(o.s); });
const h = location.hash.slice(1); if (P[h] && !["admin", "achats"].includes(h)) page = h;
if (DEMO) enter(true); else { gate(); if (ls.get(KA)) startAdmin(); else if (code) enter(); if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => { }); }
