// Menyvakt: ser etter nye menyar hos kafear og restaurantar og legg ut eit «Ny meny»-oppslag.
//
// Køyr:  npm run menyvakt
//        npm run menyvakt -- --prov   (vis kva som er endra, skriv ingenting)
//
// Kva skriptet gjer:
// - Hentar kvar side i SIDER nedanfor og plukkar ut teksten mellom `start` og `slutt`
//   (første linje som inneheld teksten). Med `pdfar: true` kjem lenkjer til PDF-ar med som
//   eigne linjer, så ein ny «Julemeny 2027.pdf» vert fanga opp sjølv om resten av sida er lik.
// - Samanliknar med teksten frå førre køyring i scripts/menyvakt-tilstand.json. Første gong ei
//   side vert sjekka, vert teksten berre lagra.
// - Har menyen fått minst MIN_NYE_LINJER nye linjer, eller det har kome ein ny PDF, legg
//   skriptet inn eit oppslag («Ny meny på …») i src/app/data/oppslag.json med lenkje til
//   menyen. Oppslaget seier ikkje kva som står på menyen. Det er merkt `automatisk: true`, og
//   eit eldre automatisk oppslag for same bedrift vert bytt ut.
// - Små endringar (t.d. ein ny pris) gjev ikkje oppslag, men teksten vert lagra.
// - Får vi ikkje henta ei side, eller finn ikkje `start`, vert det skrive ei åtvaring i loggen,
//   og den lagra teksten vert ståande, så ein mellombels feil ikkje gjev falsk «ny meny».
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TILSTAND = resolve(rot, 'scripts/menyvakt-tilstand.json');
const OPPSLAG = resolve(rot, 'src/app/data/oppslag.json');
const MIN_NYE_LINJER = 3;
const PAUSE_MS = 300;

// Sider som skal overvakast. `start` og `slutt` avgrensar menyen, så endringar i meny,
// botntekst og stillingsannonsar ikkje gjev falsk alarm. Utan `start` vert heile sida brukt.
// `pdfar: true` er for sider der menyen ligg som PDF. `namn` vert brukt i overskrifta på oppslaget.
const SIDER = [
  {
    bedriftId: 'gloppen-hotell',
    namn: 'Restaurant Stovene',
    url: 'https://gloppenhotell.no/5-retters-smaksmeny/',
    start: 'smaksmeny av sesongens',
    slutt: 'Reserver bord',
  },
  {
    bedriftId: 'solvane-matbar',
    namn: 'Sølvane Matbar',
    url: 'https://www.solvanematbar.no/',
    pdfar: true,
  },
  {
    bedriftId: 'forktap',
    namn: 'Forktap',
    url: 'https://www.forktapsandane.no/menus',
    start: 'BURGER',
    slutt: 'Forktap',
  },
];

const prov = process.argv.slice(2).includes('--prov');

const idag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo' }).format(new Date());
const vent = (ms) => new Promise((r) => setTimeout(r, ms));

async function hent(url) {
  const svar = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Bu i Gloppen menyvakt)' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!svar.ok) throw new Error(`HTTP ${svar.status}`);
  return svar.text();
}

// ---------- Tekst ut av HTML ----------

const ENTITETAR = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function utanEntitetar(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (heile, e) => {
    if (e[0] === '#') {
      const kode = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(kode) ? String.fromCodePoint(kode) : heile;
    }
    return ENTITETAR[e.toLowerCase()] ?? heile;
  });
}

function lesbarUrl(url) {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/** Ei linje per PDF-lenkje på sida, t.d. "[PDF] /onewebmedia/Julemeny 2026.pdf". */
export function pdfLinjer(html) {
  const pdfar = [...html.matchAll(/href="([^"]+\.pdf)"/gi)].map(
    (m) => `[PDF] ${lesbarUrl(utanEntitetar(m[1]))}`,
  );
  return [...new Set(pdfar)];
}

/** Synlege tekstlinjer på sida. */
export function tekstlinjer(html) {
  const tekst = utanEntitetar(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '\n'),
  );
  const linjer = tekst
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 1);
  // Same linje to gonger etter kvarandre (t.d. mobil- og datamaskinversjon) tel som éi.
  const utan = linjer.filter((l, i) => l !== linjer[i - 1]);
  return utan;
}

/** Linjene frå første som inneheld `start` til (men ikkje med) neste som inneheld `slutt`. */
export function utsnitt(linjer, start, slutt) {
  if (!start) return linjer;
  const fra = linjer.findIndex((l) => l.includes(start));
  if (fra < 0) return undefined;
  const til = slutt ? linjer.findIndex((l, i) => i > fra && l.includes(slutt)) : -1;
  return linjer.slice(fra, til < 0 ? undefined : til);
}

/** Linjer som er nye og som er borte, utan omsyn til rekkjefølgje. */
export function skilnad(gamle, nye) {
  const g = new Set(gamle);
  const n = new Set(nye);
  return { nye: nye.filter((l) => !g.has(l)), borte: gamle.filter((l) => !n.has(l)) };
}

// ---------- Oppslag ----------

/** Er dette ein ny meny, og ikkje berre ei lita endring? */
export function erNyMeny(s) {
  return s.nye.some((l) => l.startsWith('[PDF] ')) || s.nye.length >= MIN_NYE_LINJER;
}

/** Lenkje til den nye menyen: den nye PDF-en om det kom ein, elles sjølve sida. */
export function menylenkje(side, nye) {
  const pdf = nye.find((l) => l.startsWith('[PDF] '));
  return pdf ? new URL(pdf.slice('[PDF] '.length), side.url).href : side.url;
}

/** Legg inn «Ny meny»-oppslaget for sida og byter ut eit eldre automatisk oppslag for bedrifta. */
export function medNyMeny(oppslag, side, lenkje, idag) {
  const nytt = {
    id: `ny-meny-${side.bedriftId}-${idag}`,
    bedriftId: side.bedriftId,
    type: 'ny-meny',
    tittel: `Ny meny på ${side.namn}`,
    tekst: `${side.namn} har fått ny meny. Sjå heile menyen på nettsida deira.`,
    fra: idag,
    lenkje,
    kjelde: side.url,
    automatisk: true,
  };
  // Eit eldre automatisk oppslag for same bedrift vert bytt ut med det nye.
  const andre = oppslag.filter((o) => !(o.automatisk && o.bedriftId === side.bedriftId));
  return [nytt, ...andre];
}

// ---------- Køyring ----------

async function main() {
  const tilstand = existsSync(TILSTAND) ? JSON.parse(readFileSync(TILSTAND, 'utf8')) : {};
  let oppslag = JSON.parse(readFileSync(OPPSLAG, 'utf8'));
  let nyeOppslag = 0;

  for (const side of SIDER) {
    let linjer;
    try {
      const html = await hent(side.url);
      linjer = utsnitt(tekstlinjer(html), side.start, side.slutt);
      if (linjer && side.pdfar) linjer.push(...pdfLinjer(html));
    } catch (e) {
      console.warn(`Åtvaring: ${side.namn}: fekk ikkje henta ${side.url} (${e.message}).`);
      continue;
    }
    if (!linjer?.length) {
      console.warn(
        `Åtvaring: ${side.namn}: fann ikkje «${side.start}» på ${side.url}. ` +
          'Sida kan vere bygd om; sjå over `start` i SIDER.',
      );
      continue;
    }

    const forrige = tilstand[side.url];
    const erEndra = !forrige || forrige.linjer.join('\n') !== linjer.join('\n');
    if (!forrige) {
      console.log(`${side.namn}: ny side, lagrar teksten.`);
    } else if (erEndra) {
      const s = skilnad(forrige.linjer, linjer);
      console.log(`${side.namn}: ${s.nye.length} nye og ${s.borte.length} borte linjer.`);
      if (erNyMeny(s)) {
        const lenkje = menylenkje(side, s.nye);
        oppslag = medNyMeny(oppslag, side, lenkje, idag);
        nyeOppslag++;
        console.log(`  → Legg ut «Ny meny på ${side.namn}» med lenkje til ${lenkje}`);
      } else {
        console.log('  → Lita endring, ikkje noko oppslag.');
      }
    } else {
      console.log(`${side.namn}: uendra.`);
    }

    tilstand[side.url] = {
      namn: side.namn,
      bedriftId: side.bedriftId,
      endra: erEndra ? idag : forrige.endra,
      linjer,
    };
    await vent(PAUSE_MS);
  }

  if (prov) return;
  writeFileSync(TILSTAND, JSON.stringify(tilstand, null, 2) + '\n');
  if (nyeOppslag) writeFileSync(OPPSLAG, JSON.stringify(oppslag, null, 2) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
