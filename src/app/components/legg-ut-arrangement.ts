import { Component } from '@angular/core';
import { ARRANGEMENT_KJELDER, KONTAKTPERSON } from '../kontakt';

/**
 * Forklarer korleis eit arrangement kjem med på sida: legg det ut i ei av kjeldene
 * vi hentar frå, eller ta kontakt. Brukt inne i ein `<p>`.
 */
@Component({
  selector: 'app-legg-ut-arrangement',
  template: `Legg arrangementet ut i
    <a [href]="kjelder[0].url" target="_blank" rel="noopener">{{ kjelder[0].namn }}</a> eller på
    <a [href]="kjelder[1].url" target="_blank" rel="noopener">{{ kjelder[1].namn }}</a>, så kjem det
    med her av seg sjølv innan eit døgn. Får du det ikkje til, kan du ta kontakt med
    {{ kontakt }}.`,
})
export class LeggUtArrangement {
  protected readonly kjelder = ARRANGEMENT_KJELDER;
  protected readonly kontakt = KONTAKTPERSON;
}
