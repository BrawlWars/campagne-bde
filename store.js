/* Accès aux données. Deux versions avec les mêmes fonctions : Firebase (vraies données) et démo (en mémoire).
   Tout ce qui est nouveau (opérations, groupes, mouvements, dettes, réglages) est rangé dans la collection
   teams/liste/entries avec un champ "k" : ce découpage évite de multiplier les règles Firestore. */
import { day, addDays } from "./calc.js";
const firebaseConfig = {
  apiKey: "AIzaSyAxVGPcCRkca9GQ9Lm2AsnSMHtXcFcWzRA",
  authDomain: "campagne-bde-e0bc8.firebaseapp.com",
  projectId: "campagne-bde-e0bc8",
  storageBucket: "campagne-bde-e0bc8.firebasestorage.app",
  messagingSenderId: "358004819258",
  appId: "1:358004819258:web:f206defc581b48b9a4bc03"
};
export const SHARED = ["purchases", "buyTypes"], TEAM = ["entries", "members", "banks", "platforms", "categories"];
const ORDER = { entries: ["ts", "desc"], purchases: ["ts", "desc"] };

export async function firebaseStore() {
  const V = "https://www.gstatic.com/firebasejs/10.12.2/";
  const [A, U, F] = await Promise.all(["app", "auth", "firestore"].map(x => import(`${V}firebase-${x}.js`)));
  const app = A.initializeApp(firebaseConfig), auth = U.getAuth(app), db = F.getFirestore(app);
  const path = (c, team = "liste") => SHARED.includes(c) ? [c] : ["teams", team, c];
  return {
    /* Utilisateur déjà connecté sur cet appareil, sinon null (les connexions anonymes de l'ancienne appli ne comptent pas) */
    user: () => new Promise(ok => { const u = U.onAuthStateChanged(auth, x => { ok(x && !x.isAnonymous ? x.email : null); setTimeout(() => u()); }); }),
    login: async (mail, pw) => (await U.signInWithEmailAndPassword(auth, mail, pw)).user.email,
    reset: mail => U.sendPasswordResetEmail(auth, mail),
    logout: () => U.signOut(auth),
    listen: (c, cb, err) => F.onSnapshot(F.query(F.collection(db, ...path(c)), F.orderBy(...(ORDER[c] || ["name"]))),
      s => cb(c, s.docs.map(d => ({ id: d.id, ...d.data() }))), err),
    add: async (c, d) => (await F.addDoc(F.collection(db, ...path(c)), d)).id,
    put: (c, id, d) => F.setDoc(F.doc(db, ...path(c), id), d),
    merge: (c, id, d) => F.setDoc(F.doc(db, ...path(c), id), d, { merge: true }),
    patch: (c, id, d) => F.updateDoc(F.doc(db, ...path(c), id), d),
    del: (c, id) => F.deleteDoc(F.doc(db, ...path(c), id)),
    /* Données rangées sous les anciens codes d'équipe */
    async oldTeams() {
      const o = {}; (await F.getDocs(F.collectionGroup(db, "entries"))).docs.forEach(d => { const k = d.ref.parent.parent.id; if (k !== "liste") (o[k] ||= []).push(d.id); }); return o;
    },
    async readTeam(team) {
      const o = {}; for (const c of TEAM) o[c] = (await F.getDocs(F.collection(db, ...path(c, team)))).docs.map(d => ({ id: d.id, ...d.data() })); return o;
    }
  };
}

export function demoStore() {
  const D = demoData(), subs = []; let n = 0;
  const fire = c => subs.filter(x => x.c === c).forEach(x => x.cb(c, structuredClone([...D[c]].sort((a, b) => c === "entries" || c === "purchases" ? (b.ts || 0) - (a.ts || 0) : a.name < b.name ? -1 : 1))));
  const set = (o, p, v) => { const k = p.split("."), l = k.pop(); let t = o; for (const x of k) t = t[x] ||= {}; t[l] = v; };
  const deep = (o, d) => { for (const k in d) if (d[k] && typeof d[k] === "object" && !Array.isArray(d[k])) deep(o[k] ||= {}, d[k]); else o[k] = d[k]; };
  const find = (c, id) => D[c].find(x => x.id === id);
  return {
    demo: true,
    listen(c, cb) { const x = { c, cb }; subs.push(x); queueMicrotask(() => fire(c)); return () => subs.splice(subs.indexOf(x), 1); },
    async add(c, d) { const id = "n" + ++n; D[c].push({ id, ...structuredClone(d) }); fire(c); return id; },
    async put(c, id, d) { D[c] = D[c].filter(x => x.id !== id); D[c].push({ id, ...structuredClone(d) }); fire(c); },
    async merge(c, id, d) { let o = find(c, id); if (!o) D[c].push(o = { id }); deep(o, structuredClone(d)); fire(c); },
    async patch(c, id, d) { const o = find(c, id); if (o) for (const k in d) set(o, k, structuredClone(d[k])); fire(c); },
    async del(c, id) { D[c] = D[c].filter(x => x.id !== id); fire(c); }
  };
}

function demoData() {
  const t = day(), d = n => addDays(t, n), N = ["Léa", "Hugo", "Inès", "Tom", "Sarah", "Louis", "Emma", "Nathan", "Chloé", "Paul", "Manon", "Adam"];
  let ts = 1; const e = [], add = x => { e.push({ id: "d" + ts, ts: ts++, ...x }); };
  const slots = (ms, st, f = () => ({})) => Object.fromEntries(st.map((s, k) => [k, { m: ms[k], s, ...f(k, s) }]));
  add({ id: "cfg", k: "cfg", open: 850, opend: d(-32), goal: 3000, conv: 65, bud: { Alcool: 600, Snacks: 250, Goodies: 400 } });
  add({ k: "grp", n: "Groupe A", ms: N.slice(0, 9) }); add({ k: "grp", n: "Groupe B", ms: N.slice(3, 12) });
  const o1 = [2.05, 3.4, 3.5], o2 = [2.3, 3.2, 3.1], sw = [100, 65, 67, 58, 38, 39, 56, 37, 38];
  add({ k: "op", c: "bet", m: "Groupe A", p: "Winamax", t1: "Lyon – Lens", t2: "Nice – Lille", dt: d(-20) + "T20:45", o1, o2, bt: "refund", rc: "cash", rp: 100, rm: 100, res: [0, 1], resd: d(-19), d: d(-23), amt: 246.32, st: "recu",
    slots: slots(N, sw, (k, s) => ({ av: true, avd: d(-22), pl: true, bk: k === 1 ? 426.4 : s, bkd: d(-15 + k % 3) })) });
  add({ k: "op", c: "bet", m: "Groupe A", p: "Betclic", t1: "Rennes – Brest", t2: "Monaco – Nantes", dt: d(-3) + "T21:00", o1: [1.95, 3.5, 3.8], o2: [1.7, 3.9, 4.6], bt: "refund", rc: "fb", rp: 100, rm: 100, fx: 7, res: [0, 0], resd: d(-2), d: d(-6), amt: 0, st: "val",
    slots: slots(N, [100, 40, 33, 50, 22, 18, 45, 20, 17], () => ({ av: true, avd: d(-5), pl: true })) });
  add({ k: "op", c: "bet", m: "Groupe B", p: "Unibet", t1: "Toulouse – Metz", t2: "Strasbourg – Angers", dt: d(1) + "T19:00", o1: [1.9, 3.5, 4], o2: [1.75, 3.7, 4.6], bt: "refund", rc: "fb", rp: 100, rm: 100, fx: 30, res: null, d: d(-1), amt: 0, st: "att",
    slots: slots(N.slice(3), [60, 27, 21, 31, 14, 11, 27, 12, 10], k => ({ av: k < 6, avd: d(-1), pl: k < 4 })) });
  add({ c: "bank", m: "Manon", sp: "Léa", p: "Boursorama", amt: 80, step: "done", st: "recu", d: d(-24), recd: d(-12) });
  add({ c: "bank", m: "Paul", sp: "Hugo", p: "Fortuneo", amt: 80, step: "paid", st: "val", d: d(-18), dl: d(20) });
  add({ c: "bank", m: "Adam", sp: "Léa", p: "Hello bank!", amt: 80, step: "open", st: "att", d: d(-9), dl: d(4) });
  add({ c: "x:Événements", m: "Sarah", amt: 312.5, st: "recu", d: d(-8), n: "Soirée raclette" });
  add({ c: "x:Sponsoring et dons", m: "Tom", amt: 250, st: "val", d: d(-4), n: "Partenariat snack" });
  add({ c: "x:Ventes", m: "Emma", amt: 96, st: "recu", d: d(-5), n: "Vente de crêpes" });
  add({ k: "debt", m: "Nathan", v: 15, n: "Cotisation", d: d(-7) });
  const P = (o, i) => ({ id: "p" + i, ts: i, ...o });
  return {
    entries: e, banks: [], platforms: [], categories: [], buyTypes: [{ id: "b1", name: "Snacks" }, { id: "b2", name: "Goodies" }],
    members: N.map((name, i) => ({ id: "m" + i, name, acc: { Winamax: "ok", Betclic: i < 10 ? "ok" : "open", Unibet: i > 2 ? "ok" : "can", PokerStars: i % 4 ? "can" : "used", PMU: i % 3 ? "can" : "used" } })),
    purchases: [P({ m: "Hugo", t: "Snacks", q: 12, amt: 64.3, d: d(-14), pay: "caisse" }, 1), P({ m: "Chloé", t: "Goodies", q: 50, amt: 135, d: d(-10), pay: "perso", n: "Autocollants" }, 2), P({ m: "Louis", t: "Alcool", q: 6, amt: 72, d: d(-6) }, 3)]
  };
}
