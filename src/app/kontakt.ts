/**
 * Kven folk tek kontakt med for å få noko med på sida eller melde frå om feil.
 * Folk som brukar sida, kjenner ikkje GitHub, så vi lenkjer ikkje dit.
 */
export const KONTAKTPERSON = 'Stian Nesdal';

/**
 * Stader der arrangørar sjølve kan leggje ut arrangement som vi hentar inn
 * av oss sjølve to gonger om dagen (sjå `npm run import`).
 */
export const ARRANGEMENT_KJELDER = [
  { namn: 'kalenderen til Gloppen kommune', url: 'https://www.gloppen.kommune.no/kalender' },
  { namn: 'Visit Gloppen', url: 'https://www.visit-gloppen.no' },
] as const;
