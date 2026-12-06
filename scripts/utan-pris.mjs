// Prisar skal aldri visast på sida: dei endrar seg og vert fort feil. Importane brukar desse
// funksjonane for å luke ut avsnitt og setningar som nemner pris.
// `oppslag.service.spec.ts` sjekkar at det ikkje står prisar i datafilene, med eit mønster
// som er ein del av dette (beløp med kr, kroner, NOK eller ,-). Hald dei i takt.

const PRIS =
  /\bkr\.?\s*\d|\d[\d .]*\s*(kr|kroner|nok)\b|\d+\s*,-|\b(billett)?pris(en|ar|ane|er|ene)?\b|\bpåmeldingsavgift|\binngangspenga?r?\b|early bird|billettsal/i;

/** Nemner teksten ein pris? */
export const omPris = (tekst) => PRIS.test(tekst);

/** Teksten utan setningane som nemner pris. */
export function utanPris(tekst) {
  return tekst
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !omPris(s))
    .join(' ')
    .trim();
}
