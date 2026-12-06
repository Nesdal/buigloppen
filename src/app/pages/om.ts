import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LeggUtArrangement } from '../components/legg-ut-arrangement';
import { KONTAKTPERSON } from '../kontakt';

@Component({
  selector: 'app-om',
  imports: [LeggUtArrangement, RouterLink],
  template: `
    <div class="innhald seksjon smal">
      <h1>Om Bu i Gloppen</h1>
      <p class="ingress">
        Bu i Gloppen er ei side for oss som bur i Gloppen: kva som skjer, kvar du handlar, og kva
        ein kan finne på i kvardagen, frå Hyen til Byrkjelo.
      </p>

      <h2>Motstykket til Visit Gloppen</h2>
      <p>
        <a href="https://www.visit-gloppen.no" target="_blank" rel="noopener">Visit Gloppen</a>
        viser fram Gloppen for turistar og andre som kjem på besøk, med turar, overnatting og
        opplevingar. Bu i Gloppen ser same bygda frå innsida. Her finn du det du treng når du bur
        her: butikkar og verkstader, trening og lag for alle aldrar, kinoprogrammet, lokalmat,
        lokale til leige og det som skjer denne veka.
      </p>
      <p>
        Sida er særleg laga for dei som nettopp har flytta hit og vil kome inn i bygda. Start gjerne
        med <a routerLink="/ny-i-gloppen">Ny i Gloppen</a> eller
        <a routerLink="/for-deg">Tips for deg</a>.
      </p>

      <h2>Kvar kjem innhaldet frå?</h2>
      <p>
        Arrangement og kinoprogram vert henta inn av seg sjølv to gonger i døgnet frå kalenderen til
        Gloppen kommune, Visit Gloppen, Trivselshagen og billettsidene til nokre arrangørar.
        Bedriftene, laga og lokala er lagde inn for hand. Opningstider og tider kan endre seg, så
        sjekk gjerne med dei det gjeld før du dreg.
      </p>

      <h2>Har du eit arrangement?</h2>
      <p><app-legg-ut-arrangement /></p>

      <h2>Manglar noko, eller er noko feil?</h2>
      <p>
        Vil du ha med bedrifta, laget eller lokalet ditt, har du noko nytt å fortelje, eller har du
        sett noko som ikkje stemmer? Ta kontakt med {{ kontakt }}. Det er gratis å vere med.
      </p>

      <h2>Opne data</h2>
      <p>
        Bedriftslista og aktivitetane er lagra i eit enkelt format som kan eksporterast til CSV,
        slik at dei kan delast med andre lokale nettstader, også Visit Gloppen.
      </p>
    </div>
  `,
})
export class Om {
  protected readonly kontakt = KONTAKTPERSON;
}
