// Hentar arrangement frå kalenderen til Gloppen kommune og legg dei inn i
// src/app/data/aktivitetar.json.
//
// Køyr:  npm run import:kommunekalender
//        npm run import:kommunekalender -- --prov   (vis kva som ville endra seg, skriv ikkje)
//
// Korleis:
// - Kalendersida til kommunen (gloppen.kommune.no/kalender) vert lasta med JavaScript frå eit
//   internt API som avviser kall utanfrå, og ho har ingen ICS- eller RSS-feed. Lista over
//   arrangement hentar vi difor frå den offentlege kalenderfeeden til Duito for Sandane
//   (duito.net/sted/sandane.ics). Duito hentar sjølv det meste frå kommunekalenderen.
// - For kvart arrangement les vi Duito-sida for å finne lenkja til arrangementet hjå kommunen,
//   og så kommunesida for arrangør, nettadresse og omtale. Kommunesida er `kjelde`, og id-en er
//   `kommune-<id hjå kommunen>`.
// - Arrangement som Duito har frå andre stader enn kommunen (t.d. TicketCo), vert hoppa over.
//   Dei høyrer heime i dei andre importane.
// - Kino vert hoppa over. Han kjem frå import:trivselshagen til kino.json.
// - Felt du har retta for hand (kategori, stad, lokale, målgruppe, arrangør, bedriftId,
//   stikkord) vert ikkje overskrivne. Arrangement som er over eller borte frå kalenderen, vert
//   fjerna.
// - Står arrangementet alt i fila frå ei anna kjelde (same dato, likt ord i tittelen og same
//   tid eller lokale), vert det ikkje lagt inn på nytt.
//
// Køyr skriptet etter dei andre importane (`npm run import` gjer det), så vinn dei andre
// kjeldene når same arrangement står fleire stader.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// Prisar legg vi ikkje inn, sidan dei endrar seg og fort vert feil.
import { omPris } from './utan-pris.mjs';

const rot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AKTIVITETAR = resolve(rot, 'src/app/data/aktivitetar.json');
const KINO = resolve(rot, 'src/app/data/kino.json');
const BEDRIFTER = resolve(rot, 'src/app/data/bedrifter.json');
const FEED = 'https://duito.net/sted/sandane.ics';
const KOMMUNE = 'https://www.gloppen.kommune.no';
const PAUSE_MS = 400;

const prov = process.argv.slice(2).includes('--prov');

// ---------- Tid ----------

const osloDel = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Oslo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Date → { dato: 'ÅÅÅÅ-MM-DD', tid: 'TT:MM' } i norsk tid. */
function oslo(d) {
  const p = Object.fromEntries(osloDel.formatToParts(d).map((x) => [x.type, x.value]));
  return { dato: `${p.year}-${p.month}-${p.day}`, tid: `${p.hour}:${p.minute}` };
}

const idag = oslo(new Date()).dato;

function nesteDag(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * ICS-tid → { dato, tid? }. «20261224T150000Z» er UTC, «20261224T160000» (utan Z, eller med
 * TZID) vert lese som norsk tid, og «20261224» (VALUE=DATE) er ein heil dag utan klokkeslett.
 */
function icsTid(verdi, param) {
  const m = verdi.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  if (h === undefined || /VALUE=DATE(?!-)/.test(param)) return { dato: `${y}-${mo}-${d}` };
  if (z) return oslo(new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi)));
  return { dato: `${y}-${mo}-${d}`, tid: `${h}:${mi}` };
}

// ---------- Henting ----------

const vent = (ms) => new Promise((r) => setTimeout(r, ms));

async function hent(url) {
  const svar = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Bu i Gloppen import)' } });
  if (!svar.ok) throw new Error(`${svar.status} for ${url}`);
  await vent(PAUSE_MS);
  return svar.text();
}

// ---------- ICS ----------

const icsTekst = (t) =>
  t.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

/** Alle VEVENT i feeden som { NAMN: { verdi, param } }. */
function lesIcs(tekst) {
  const linjer = tekst.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const ut = [];
  let e = null;
  for (const l of linjer) {
    if (l === 'BEGIN:VEVENT') e = {};
    else if (l === 'END:VEVENT') {
      if (e) ut.push(e);
      e = null;
    } else if (e) {
      const m = l.match(/^([A-Z-]+)((?:;[^:]*)?):(.*)$/);
      if (m) e[m[1]] = { param: m[2], verdi: m[3] };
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
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** HTML eller tekst med linjeskift → avsnitt med rein tekst. */
function tilAvsnitt(t) {
  return dekode(
    (t ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h\d|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Første setning(ar), maks om lag 200 teikn. */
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

// ---------- Kommunesida ----------

/** Verdien i eit felt i «cc-property-list», t.d. `organizer` eller `location`. */
function felt(html, namn) {
  const m = html.match(
    new RegExp(
      `cc-property-list-item--${namn}\\b[\\s\\S]*?cc-property-list-item-value-content">([\\s\\S]*?)</div>\\s*</dd>`,
    ),
  );
  return m?.[1];
}

function lesKommuneside(html) {
  const tittel = rydd(html.match(/cc-page-title-text">([\s\S]*?)<\/span>/)?.[1]);
  const kropp = html.match(/cc-page-body-content">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/)?.[1];
  const arr = felt(html, 'organizer') ?? '';
  const arrangor = rydd(arr.match(/cc-teaser-title-text">([\s\S]*?)<\/span>/)?.[1]);
  const nettstad = arr.match(/href="(https?:\/\/[^"]+)"/)?.[1];
  return {
    tittel: tittel || undefined,
    avsnitt: tilAvsnitt(kropp),
    stad: rydd(felt(html, 'location')) || undefined,
    arrangor: arrangor || undefined,
    // Berre https-adresser, elles vert kommunesida brukt som nettstad.
    nettstad: nettstad?.startsWith('https://') ? dekode(nettstad) : undefined,
  };
}

/** Lenkja til kjelda i schema.org Event på Duito-sida (`offers.url`). */
function kjeldeIDuitoside(html) {
  for (const [, json] of html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const j = JSON.parse(json);
      if (j?.['@type'] === 'Event') return j.offers?.url ?? j.organizer?.url;
    } catch {
      // Ugyldig JSON-LD.
    }
  }
  return undefined;
}

/** «…CalendarEvent.aspx?Id=31113&lang=11…» → 31113. */
const kommuneId = (url) =>
  /gloppen\.kommune\.no\/Kalender\/CalendarEvent\.aspx/i.test(url ?? '')
    ? url.match(/[?&]Id=(\d+)/i)?.[1]
    : undefined;

// ---------- Omsetjing til Aktivitet ----------

// Første treff i lokalenamnet (eller tittelen) avgjer lokale og stad. Rekkjefølgja tel.
// `null` som lokale = bruk namnet slik det står i kalenderen.
const STADER = [
  [/kino/i, 'KINO', 'Sandane'],
  [/Trivselshagen 2\b|Trivselshallen,? bane 2/i, 'Trivselshallen, bane 2', 'Sandane'],
  [/Kultursalen i Trivselshagen/i, 'Trivselshagen kultursal', 'Sandane'],
  [/Kulturhuset Trivselshagen/i, 'Trivselshagen', 'Sandane'],
  [/Trivsel/i, null, 'Sandane'],
  [/Gloppen hotell/i, 'Gloppen Hotell', 'Sandane'],
  [/Gimle/i, 'Grendehuset Gimle', 'Sandane'],
  [/Frivilligsentral/i, 'Gloppen frivilligsentral', 'Sandane'],
  [/Stilstova|STIL-?\s?stova/i, 'STIL-stova', 'Sandane'],
  [/Lauget/i, 'Lauget', 'Sandane'],
  [/Ljosborg/i, 'Ljosborgstova, Nordfjord folkehøgskule', 'Sandane'],
  [/Sølvane Gard/i, 'Sølvane Gard', 'Kandal'],
  [/Sølvane Matbar/i, 'Sølvane Matbar', 'Sandane'],
  [/Gimmestad/i, null, 'Sørstranda'],
  [/Vereide/i, null, 'Vereide'],
  [/Kandal/i, null, 'Kandal'],
  [/Hyen/i, null, 'Hyen'],
  [/Byrkjelo/i, null, 'Byrkjelo'],
  [/Hestenes/i, null, 'Hestenesøyri'],
  [/Breim|Reed|Råd\b/i, null, 'Breim'],
  [/Nordstranda/i, null, 'Nordstranda'],
  [/Sørstranda/i, null, 'Sørstranda'],
  [/Sandane|folkebibliotek|Folkemuseum|Firda|Sandane kyrkje/i, null, 'Sandane'],
];

function kategori(tekst) {
  const t = tekst.toLowerCase();
  if (/handball|håndball|fotball|\bkamp\b|divisjon|cup\b|turnering|open hall|stemne/.test(t)) {
    return 'idrett';
  }
  if (/dugnad/.test(t)) return 'frivillig';
  if (/\bkurs|foredrag|workshop/.test(t)) return 'kurs';
  if (/marknad|marked|loppis|basar|julelåve/.test(t)) return 'marknad';
  if (/\btur\b|fjelltur|skitur/.test(t)) return 'friluft';
  if (
    /konsert|julesong|gudsteneste|messe|kyrkje|teater|museum|festival|utstilling|\bkor\b|koret|revy|show|forestilling|julefeiring|kulturskule/.test(
      t,
    )
  ) {
    return 'kultur';
  }
  return 'sosialt';
}

function stikkord(tekst) {
  const t = tekst.toLowerCase();
  const ord = [];
  if (/\bjul|advent|romjul|andredag|nyttår/.test(t)) ord.push('jul');
  if (/konsert|julesong|\bkor\b|koret|musikk|allsong/.test(t)) ord.push('musikk');
  if (/julebord|lunsj|middag|lutefisk|vinsmaking|matbar/.test(t)) ord.push('mat');
  return ord;
}

const bedrifter = JSON.parse(readFileSync(BEDRIFTER, 'utf8'));
const normNamn = (t) => (t ?? '').toLowerCase().replace(/[^a-zæøå0-9]+/g, '');
/** Bedrift i katalogen med same namn som arrangøren eller lokalet. */
const finnBedrift = (...namn) =>
  bedrifter.find((b) => namn.some((n) => n && normNamn(b.namn) === normNamn(n)));

const kinofilmar = new Set(
  (JSON.parse(readFileSync(KINO, 'utf8')).filmar ?? []).map((f) => normNamn(f.tittel)),
);

/** Duito-hending (+ eventuelt kommunesida) → Aktivitet, eller null om ho skal hoppast over. */
function tilAktivitet(e, id, kjelde, side) {
  const start = icsTid(e.DTSTART?.verdi ?? '', e.DTSTART?.param ?? '');
  if (!start) return null;
  const slutt = e.DTEND ? icsTid(e.DTEND.verdi, e.DTEND.param) : null;

  const tittel = side?.tittel ?? rydd(icsTekst(e.SUMMARY?.verdi ?? ''));
  const stadnamn = side?.stad ?? rydd(icsTekst(e.LOCATION?.verdi ?? ''));
  const treff = STADER.find(([re]) => re.test(stadnamn)) ?? STADER.find(([re]) => re.test(tittel));
  if (treff?.[1] === 'KINO') return null;
  const stad = treff?.[2] ?? 'Anna stad i Gloppen';
  if (!treff) console.warn(`  Kjende ikkje att staden for «${tittel}» (${stadnamn}).`);
  const lokale = treff?.[1] ?? (stadnamn || undefined);

  // Omtale frå kommunesida, elles frå Duito (utan lenkja til Duito som står sist).
  const duitoTekst = icsTekst(e.DESCRIPTION?.verdi ?? '').replace(
    /\s*https:\/\/duito\.net\/\S*$/,
    '',
  );
  const alle = side?.avsnitt?.length ? side.avsnitt : tilAvsnitt(duitoTekst);
  const avsnitt = alle.filter((l) => !omPris(l));
  const heile = `${tittel} ${alle.join(' ')} ${side?.arrangor ?? ''}`;

  const a = { id, tittel, type: 'arrangement', kategori: kategori(heile), stad };
  if (lokale) a.lokale = lokale;
  a.kortSkildring = kortTekst(avsnitt, tittel);
  const skildring = avsnitt.join('\n\n');
  if (skildring && skildring !== a.kortSkildring) a.skildring = skildring;

  a.dato = start.dato;
  if (slutt) {
    // Kveldsarrangement som sluttar før kl. 06 dagen etter, er eitt arrangement, ikkje to dagar.
    const overNatta = slutt.dato === nesteDag(a.dato) && (slutt.tid ?? '00:00') < '06:00';
    // Heildagsarrangement: DTEND er dagen etter siste dag.
    const sisteDag = slutt.tid ? slutt.dato : leggTilDagar(slutt.dato, -1);
    if (sisteDag > a.dato && !overNatta) a.sluttdato = sisteDag;
  }
  if (start.tid) a.starttid = start.tid;
  if (start.tid && slutt?.tid && slutt.tid !== start.tid && !a.sluttdato) a.sluttid = slutt.tid;
  if (/vinsmaking|aldersgrense\s*(18|20)|18\s*års?\s*grense/i.test(heile)) a.malgruppe = ['vaksne'];

  const bedrift = finnBedrift(side?.arrangor, lokale, stadnamn);
  const arrangor = side?.arrangor ?? bedrift?.namn;
  if (arrangor) a.arrangor = arrangor;
  if (bedrift) a.bedriftId = bedrift.id;
  a.nettstad = side?.nettstad ?? kjelde;
  const ord = stikkord(heile);
  if (ord.length) a.stikkord = ord;
  a.kjelde = kjelde;
  a.sjekka = idag;
  return a;
}

function leggTilDagar(iso, dagar) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dagar);
  return d.toISOString().slice(0, 10);
}

// ---------- Fletting inn i aktivitetar.json ----------

// `pamelding` set ikkje denne importen, men TicketCo- og Trivselshagen-importen kan leggje
// billettlenkja inn på eit arrangement herifrå. Då skal ho bli ståande.
const HANDFELT = [
  'kategori',
  'stad',
  'lokale',
  'malgruppe',
  'arrangor',
  'bedriftId',
  'stikkord',
  'pamelding',
];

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

const erImportert = (a) => a.id?.startsWith('kommune-') && !!kommuneId(a.kjelde);
const erKomande = (a) => (a.sluttdato ?? a.dato ?? '') >= idag;

// Ord som er for vanlege til å seie at to titlar er same arrangement.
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
 * Same arrangement frå ei anna kjelde: same dato, minst eitt likt ord i tittel eller arrangør,
 * og anten same starttid, same lokale eller to like ord. Andre kjelder har ofte ulik tid
 * (dørene opnar og konserten byrjar), difor er lokale eller fleire ord godt nok. Arrangøren er
 * med fordi titlane kan vere heilt ulike: «Julekonsert i Ljosborgstova» frå Sølvane Gard og
 * Ose Kammerspel er «Julekonsert - Sølvane Gard og Ose Kammerspel med venner» på TicketCo.
 */
function finnDuplikat(a, andre) {
  const mine = ord(`${a.tittel} ${a.arrangor ?? ''}`);
  return andre.find((b) => {
    if (b.type !== 'arrangement' || b.dato !== a.dato) return false;
    const deira = [...new Set(ord(`${b.tittel} ${b.arrangor ?? ''}`))];
    const felles = deira.filter((o) => mine.some((m) => likeOrd(m, o))).length;
    if (!felles) return false;
    const sameTid = !a.starttid || !b.starttid || a.starttid === b.starttid;
    const sameLokale = a.lokale && b.lokale && normNamn(a.lokale) === normNamn(b.lokale);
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

console.log(`Hentar ${FEED} …`);
let hendingar;
try {
  hendingar = lesIcs(await hent(FEED));
} catch (feil) {
  // Ikkje stopp den nattlege jobben: dei andre importane skal framleis kome med.
  console.warn(`Fekk ikkje henta kalenderen: ${feil.message}. Ingenting er endra.`);
  process.exit(0);
}
console.log(`  ${hendingar.length} arrangement i feeden.`);

const eksisterande = JSON.parse(readFileSync(AKTIVITETAR, 'utf8'));
const gamle = new Map(eksisterande.filter(erImportert).map((a) => [a.id, a]));
const andre = eksisterande.filter((a) => !erImportert(a));

const nye = new Map();
const hoppa = { kino: 0, annaKjelde: 0, over: 0, duplikat: [] };
const feila = new Set();
const sider = new Map(); // kommune-id → lesKommuneside(...)

for (const e of hendingar) {
  if (/CANCELLED/i.test(e.STATUS?.verdi ?? '')) continue;
  const tittel = rydd(icsTekst(e.SUMMARY?.verdi ?? ''));
  const stadnamn = rydd(icsTekst(e.LOCATION?.verdi ?? ''));
  const start = icsTid(e.DTSTART?.verdi ?? '', e.DTSTART?.param ?? '');
  if (!start || start.dato < idag) {
    hoppa.over++;
    continue;
  }
  if (/kino/i.test(stadnamn) || kinofilmar.has(normNamn(tittel))) {
    hoppa.kino++;
    continue;
  }

  // Duito-sida fortel kvar arrangementet kjem frå.
  const duitoUrl = e.URL?.verdi;
  if (!duitoUrl) continue;
  let kjelde;
  try {
    kjelde = kjeldeIDuitoside(await hent(duitoUrl));
  } catch (feil) {
    console.warn(`  Fekk ikkje henta ${duitoUrl}: ${feil.message}.`);
    feila.add(duitoUrl);
    continue;
  }
  const kid = kommuneId(kjelde);
  if (!kid) {
    hoppa.annaKjelde++;
    continue;
  }
  const id = `kommune-${kid}`;
  // Kommunesida svarar 404 utan `lang` og `mid1`, så vi brukar lenkja slik Duito har henne.
  const kjeldeUrl = new URL(dekode(kjelde), KOMMUNE).href.replace(/^http:/, 'https:');

  if (!sider.has(kid)) {
    try {
      sider.set(kid, lesKommuneside(await hent(kjeldeUrl)));
    } catch (feil) {
      console.warn(
        `  Fekk ikkje henta ${kjeldeUrl}: ${feil.message}. Brukar opplysningane frå Duito.`,
      );
      sider.set(kid, null);
    }
  }
  const a = tilAktivitet(e, id, kjeldeUrl, sider.get(kid));
  if (!a || !erKomande(a)) continue;

  const dup = finnDuplikat(a, andre);
  if (dup) {
    hoppa.duplikat.push(`${a.dato} ${a.tittel} = ${dup.id}`);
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
// Fekk vi ikkje henta nokre Duito-sider, veit vi ikkje kva som er borte. Behald dei gamle.
if (feila.size) {
  for (const [id, a] of gamle) if (!nye.has(id) && erKomande(a)) nye.set(id, a);
}

// Resten av fila står urørd først, så kjem arrangementa frå kommunen etter dato.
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

console.log(`\nArrangement: ${importerte.length} komande frå kommunekalenderen.`);
for (const a of lagt) console.log(`  + ${a.dato} ${a.tittel} (${a.stad}, ${a.kategori})`);
for (const id of fjerna) console.log(`  - ${gamle.get(id).dato} ${gamle.get(id).tittel}`);
for (const d of hoppa.duplikat) console.log(`  = ${d}`);
console.log(
  `${lagt.length} nye, ${fjerna.length} fjerna. Hoppa over: ${hoppa.kino} kino, ` +
    `${hoppa.annaKjelde} frå andre kjelder, ${hoppa.duplikat.length} som alt står i fila.`,
);

if (prov) {
  console.log('\n--prov: skreiv ikkje noko.');
} else {
  await skrivJson(AKTIVITETAR, resultat);
  console.log(`\nSkreiv ${resultat.length} oppføringar til ${AKTIVITETAR}.`);
}
