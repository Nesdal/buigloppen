// Hentar arrangement frå arrangørsidene på TicketCo og legg dei inn i
// src/app/data/aktivitetar.json.
//
// Køyr:  npm run import:ticketco
//        npm run import:ticketco -- --prov   (vis kva som ville endra seg, skriv ikkje)
//
// Kva skriptet gjer:
// - Les schema.org Event (JSON-LD) på arrangørsidene i ARRANGORAR nedanfor. TicketCo har inga
//   felles søk etter stad, så nye arrangørar i Gloppen må leggjast inn i lista for hand.
// - Felt du har retta for hand (kategori, stad, lokale, målgruppe, arrangør, bedriftId,
//   stikkord) vert ikkje overskrivne. Arrangement som er over eller borte frå TicketCo, vert
//   fjerna. Får vi ikkje henta sida til ein arrangør, vert arrangementa hans ståande.
// - Står arrangementet alt i fila frå ei anna kjelde (same dato og eit felles ord i tittelen),
//   vert det ikkje lagt inn på nytt. Då får den gamle oppføringa berre billettlenkja.
//
// Køyr skriptet etter dei andre importane (`npm run import` gjer det).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// Prisar legg vi ikkje inn, sidan dei endrar seg og fort vert feil.
import { omPris } from './utan-pris.mjs';

const rot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AKTIVITETAR = resolve(rot, 'src/app/data/aktivitetar.json');
const PAUSE_MS = 300;

// Arrangørar i Gloppen som sel billettar på TicketCo. `side` er oversikta over arrangementa.
const ARRANGORAR = [
  { namn: 'Gloppen Musikkforum', side: 'https://glopperock.ticketco.events/no/nb/m' },
  { namn: 'Norsk Countrytreff', side: 'https://norskcountrytreff.ticketco.shop/' },
  { namn: 'Ose Kammerspel', side: 'https://osekammerspel.ticketco.events/no/nb/m' },
];

// Første treff i namnet på staden avgjer lokale og stad. Rekkjefølgja tel.
// Arrangement der ingen av desse treffer, vert hoppa over (truleg utanfor Gloppen).
const STADER = [
  ['Gimle', 'Grendehuset Gimle', 'Sandane'],
  ['Trivselshagen', 'Trivselshagen kultursal', 'Sandane'],
  ['Gloppen Hotell', 'Gloppen Hotell', 'Sandane'],
  ['Råd', 'Råd', 'Breim'],
  ['Ljosborg', 'Ljosborgstova, Nordfjord folkehøgskule', 'Sandane'],
  ['Sandane', null, 'Sandane'],
  ['Byrkjelo', null, 'Byrkjelo'],
  ['Breim', null, 'Breim'],
  ['Hyen', null, 'Hyen'],
  ['Vereide', null, 'Vereide'],
  ['Hestenes', null, 'Hestenesøyri'],
  ['Kandal', null, 'Kandal'],
  ['Gloppen', null, 'Anna stad i Gloppen'],
];

const prov = process.argv.slice(2).includes('--prov');

const idag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo' }).format(new Date());

// ---------- Henting ----------

const vent = (ms) => new Promise((r) => setTimeout(r, ms));

async function hent(url) {
  const svar = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Bu i Gloppen import)' } });
  if (!svar.ok) throw new Error(`${svar.status} for ${url}`);
  await vent(PAUSE_MS);
  return svar.text();
}

/** Alle schema.org Event i sida. Ugyldige blokker vert hoppa over. */
function hendingarISide(html) {
  const ut = [];
  const blokker = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const [, json] of blokker) {
    try {
      const data = JSON.parse(json);
      for (const j of [data].flat().flatMap((x) => x?.['@graph'] ?? [x])) {
        if (j?.['@type'] === 'Event') ut.push(j);
      }
    } catch {
      // Ugyldig JSON-LD.
    }
  }
  return ut;
}

// ---------- Tekst ----------

const dekodeTabell = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const dekode = (t) =>
  t.replace(/&(#x?[0-9a-f]+|\w+);/gi, (heile, k) => {
    if (k[0] === '#') {
      const n = k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1));
      return Number.isFinite(n) ? String.fromCodePoint(n) : heile;
    }
    return dekodeTabell[k.toLowerCase()] ?? heile;
  });

const rydd = (t) =>
  dekode(t ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** HTML → avsnitt med rein tekst. */
function tilAvsnitt(html) {
  return dekode(
    (html ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h\d|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** «ANDREDAGSFEST 2026 i GIMLE» → «Andredagsfest 2026 i Gimle». Korte forkortingar (DJ) står. */
const ryddTittel = (t) =>
  rydd(t).replace(/\p{Lu}{4,}/gu, (o) => o[0] + o.slice(1).toLocaleLowerCase('nb'));

/**
 * Første setning(ar), maks om lag 200 teikn. Ei setning sluttar med punktum, ! eller ? før
 * mellomrom og stor bokstav, så «kl.21.00» og «ca.kl.21.45» vert ikkje kløyvde.
 */
function kortTekst(avsnitt, tittel) {
  if (!avsnitt.length) return tittel;
  const setningar = avsnitt.flatMap((l) => l.split(/(?<=[.!?])\s+(?=[\p{Lu}\d«"])/u));
  let ut = '';
  for (const s of setningar) {
    if (ut && `${ut} ${s}`.length > 200) break;
    ut = ut ? `${ut} ${s}` : s;
  }
  return ut.length > 240 ? ut.slice(0, 237).replace(/\s+\S*$/, '') + ' …' : ut;
}

function stikkord(tekst) {
  const t = tekst.toLowerCase();
  const ord = [];
  if (/\bjul|advent|romjul|andredag/.test(t)) ord.push('jul');
  if (/konsert|spelar|band\b|musikk|allsong/.test(t)) ord.push('musikk');
  if (/\bdans/.test(t)) ord.push('dans');
  return ord;
}

// ---------- Tid ----------

// TicketCo skriv tida med «Z» (UTC), men talet er norsk tid: «2026-12-26T23:00:00Z» vert vist
// som «26 des 2026 23:00» på billettsida. Vi les difor dato og klokkeslett som dei står.
const datoAv = (iso) => iso.slice(0, 10);
const tidAv = (iso) => iso.slice(11, 16);

function nesteDag(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** «Dørene opnar kl.21.00» i omtalen er betre enn starttida på billetten. */
function dorOpnar(tekst) {
  const m = tekst.match(
    /d[øo]r(?:ene|a)?\s+(?:opn|åpn)(?:ar|er|ast|es)\s+kl\.?\s*(\d{1,2})[.:](\d{2})/i,
  );
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : undefined;
}

// ---------- Omsetjing til Aktivitet ----------

function tilAktivitet(e, arrangor) {
  if (/Cancelled|Postponed/i.test(e.eventStatus ?? '')) return null;
  if (typeof e.startDate !== 'string' || typeof e.url !== 'string') return null;

  const tittel = ryddTittel(e.name);
  const stadnamn = rydd(e.location?.name);
  const treff = STADER.find(([k]) => stadnamn.includes(k) || tittel.includes(k));
  if (!treff) {
    console.warn(`  Hoppar over «${tittel}»: fann ikkje stad i Gloppen (${stadnamn}).`);
    return null;
  }
  const [, lokale, stad] = treff;

  const alle = tilAvsnitt(e.description);
  const avsnitt = alle.filter((l) => !omPris(l));
  const heile = alle.join(' ');
  const url = e.url.replace('/no/en/', '/no/nb/');
  const slug = url
    .split('/')
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const a = {
    id: `ticketco-${slug}`,
    tittel,
    type: 'arrangement',
    kategori: /foredrag|kurs/i.test(heile) ? 'kurs' : 'kultur',
    stad,
  };
  if (lokale) a.lokale = lokale;
  a.kortSkildring = kortTekst(avsnitt, tittel);
  const skildring = avsnitt.join('\n\n');
  if (skildring && skildring !== a.kortSkildring) a.skildring = skildring;

  a.dato = datoAv(e.startDate);
  if (typeof e.endDate === 'string') {
    const slutt = datoAv(e.endDate);
    // Kveldsarrangement som sluttar før kl. 06 dagen etter, er eitt arrangement, ikkje to dagar.
    const overNatta = slutt === nesteDag(a.dato) && tidAv(e.endDate) < '06:00';
    if (slutt > a.dato && !overNatta) a.sluttdato = slutt;
  }
  a.starttid = dorOpnar(heile) ?? tidAv(e.startDate);
  if (typeof e.endDate === 'string' && tidAv(e.endDate) !== a.starttid) {
    a.sluttid = tidAv(e.endDate);
  }
  if (/aldersgrense\s*(18|20)|18\s*års?\s*grense/i.test(heile)) a.malgruppe = ['vaksne'];
  a.arrangor = arrangor;
  a.pamelding = url;
  a.nettstad = url;
  const ord = stikkord(`${tittel} ${heile}`);
  if (ord.length) a.stikkord = ord;
  a.kjelde = url;
  a.sjekka = idag;
  return a;
}

// ---------- Fletting inn i aktivitetar.json ----------

const HANDFELT = ['kategori', 'stad', 'lokale', 'malgruppe', 'arrangor', 'bedriftId', 'stikkord'];

const FELTREKKJE = [
  'id',
  'tittel',
  'type',
  'kategori',
  'stad',
  'lokale',
  'kortSkildring',
  'skildring',
  'dato',
  'sluttdato',
  'starttid',
  'sluttid',
  'naar',
  'sesong',
  'malgruppe',
  'arrangor',
  'bedriftId',
  'pamelding',
  'nettstad',
  'telefon',
  'epost',
  'stikkord',
  'kjelde',
  'sjekka',
  'eksempel',
];
const sorterFelt = (a) =>
  Object.fromEntries(
    Object.keys(a)
      .sort((x, y) => (FELTREKKJE.indexOf(x) + 1 || 99) - (FELTREKKJE.indexOf(y) + 1 || 99))
      .map((k) => [k, a[k]]),
  );

const vert = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};
const erImportert = (a) => /\.ticketco\.(events|shop)$/.test(vert(a.kjelde));
const erKomande = (a) => (a.sluttdato ?? a.dato ?? '') >= idag;

// Ord som er for vanlege til å seie at to titlar er same arrangement. Utan denne lista vart
// «Julekonsert - Sølvane Gard og Ose Kammerspel» rekna som same konsert som «Julekonsert i
// Breim kyrkje» same kvelden.
const VANLEGE = new Set([
  'sandane',
  'gloppen',
  'kyrkje',
  'trivselshagen',
  'konsert',
  'julekonsert',
]);
const ord = (t) =>
  (t ?? '')
    .toLowerCase()
    .split(/[^a-zæøå0-9]+/)
    .filter((o) => o.length >= 5 && !VANLEGE.has(o));

/** «andredagsfest» og «andredagsfesten» er same ord. */
const likeOrd = (x, y) => x === y || x.startsWith(y) || y.startsWith(x);

/**
 * Same arrangement frå ei anna kjelde: same dato, minst eitt felles ord i tittel eller
 * arrangør, og anten same starttid, same lokale eller to felles ord. TicketCo og omtalen har
 * ofte ulik tid (dørene opnar og konserten byrjar), difor er lokale eller fleire ord nok.
 */
function finnDuplikat(a, andre) {
  const mine = ord(`${a.tittel} ${a.arrangor ?? ''}`);
  const norm = (t) => (t ?? '').toLowerCase().replace(/[^a-zæøå0-9]+/g, '');
  return andre.find((b) => {
    if (b.type !== 'arrangement' || b.dato !== a.dato) return false;
    const deira = [...new Set(ord(`${b.tittel} ${b.arrangor ?? ''}`))];
    const felles = deira.filter((o) => mine.some((m) => likeOrd(m, o))).length;
    if (!felles) return false;
    const sameTid = !a.starttid || !b.starttid || a.starttid === b.starttid;
    const sameLokale = a.lokale && b.lokale && norm(a.lokale) === norm(b.lokale);
    return sameTid || sameLokale || felles >= 2;
  });
}

async function skrivJson(fil, data) {
  let tekst = JSON.stringify(data, null, 2) + '\n';
  try {
    const prettier = await import('prettier');
    tekst = await prettier.format(tekst, { ...(await prettier.resolveConfig(fil)), filepath: fil });
  } catch {
    // Prettier er ikkje installert. Fila vert likevel gyldig JSON.
  }
  writeFileSync(fil, tekst, 'utf8');
}

// ---------- Hovudløp ----------

const henta = [];
const feila = new Set();
for (const { namn, side } of ARRANGORAR) {
  console.log(`Hentar ${side} …`);
  try {
    const hendingar = hendingarISide(await hent(side));
    console.log(`  ${hendingar.length} arrangement.`);
    for (const e of hendingar) {
      const a = tilAktivitet(e, namn);
      if (a && erKomande(a)) henta.push(a);
    }
  } catch (feil) {
    console.warn(`  Fekk ikkje henta ${namn}: ${feil.message}. Arrangementa står urørde.`);
    feila.add(vert(side));
  }
}

const eksisterande = JSON.parse(readFileSync(AKTIVITETAR, 'utf8'));
const gamle = new Map(eksisterande.filter(erImportert).map((a) => [a.id, a]));
const andre = eksisterande.filter((a) => !erImportert(a));

// Arrangement frå kommunekalenderen gjev etter for alle andre kjelder: import:kommunekalender
// fjernar dei sjølv når same arrangement står her. Difor vert dei ikkje rekna som duplikat.
const andreKjelder = andre.filter((a) => !a.id.startsWith('kommune-'));
const nye = new Map();
const flettaInn = [];
for (const a of henta) {
  const dup = finnDuplikat(a, andreKjelder);
  if (dup) {
    if (!dup.pamelding) {
      dup.pamelding = a.pamelding;
      flettaInn.push(dup);
    }
    continue;
  }
  const gammal = gamle.get(a.id);
  if (gammal) {
    for (const k of HANDFELT) {
      if (gammal[k] !== undefined) a[k] = gammal[k];
      else delete a[k];
    }
  }
  nye.set(a.id, sorterFelt(a));
}
// Arrangørar vi ikkje fekk henta: behald det som stod der.
for (const [id, a] of gamle) {
  if (!nye.has(id) && feila.has(vert(a.kjelde))) nye.set(id, a);
}

// Resten av fila står urørd først, så kjem arrangementa frå TicketCo etter dato.
const importerte = [...nye.values()]
  .filter(erKomande)
  .sort(
    (a, b) =>
      a.dato.localeCompare(b.dato) ||
      (a.starttid ?? '').localeCompare(b.starttid ?? '') ||
      a.id.localeCompare(b.id),
  );
const resultat = [...andre, ...importerte];

const lagt = importerte.filter((a) => !gamle.has(a.id));
const fjerna = [...gamle.keys()].filter((id) => !nye.has(id));

console.log(`\nArrangement: ${importerte.length} komande frå TicketCo.`);
for (const a of lagt) console.log(`  + ${a.dato} ${a.tittel}`);
for (const id of fjerna) console.log(`  - ${gamle.get(id).dato} ${gamle.get(id).tittel}`);
for (const a of flettaInn) console.log(`  ~ ${a.dato} ${a.tittel} (fekk billettlenkje)`);
console.log(`${lagt.length} nye, ${fjerna.length} fjerna, ${flettaInn.length} fekk billettlenkje.`);

if (prov) {
  console.log('\n--prov: skreiv ikkje noko.');
} else {
  await skrivJson(AKTIVITETAR, resultat);
  console.log(`\nSkreiv ${resultat.length} oppføringar til ${AKTIVITETAR}.`);
}
