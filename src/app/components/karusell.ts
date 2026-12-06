import {
  afterNextRender,
  booleanAttribute,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';

/**
 * Vassrett rad med kort som ein kan sveipe eller bla i med pilknappane.
 * Legg `<li>`-element inni: `<app-karusell etikett="…"><li>…</li></app-karusell>`.
 * Knappane vert berre viste når korta ikkje får plass.
 * Med `berreMobil` er det karusell berre på smale skjermar; elles vert korta eit rutenett.
 */
@Component({
  selector: 'app-karusell',
  template: `
    <div
      class="karusell"
      [class.karusell-berre-mobil]="berreMobil()"
      role="region"
      [attr.aria-label]="etikett()"
    >
      <ul class="karusell-spor" #spor (scroll)="oppdater()" [attr.tabindex]="kanBla() ? 0 : null">
        <ng-content />
      </ul>
      @if (kanBla()) {
        <button
          type="button"
          class="karusell-knapp karusell-forrige"
          aria-label="Førre"
          [disabled]="!kanTilbake()"
          (click)="bla(-1)"
        >
          ‹
        </button>
        <button
          type="button"
          class="karusell-knapp karusell-neste"
          aria-label="Neste"
          [disabled]="!kanFram()"
          (click)="bla(1)"
        >
          ›
        </button>
      }
    </div>
  `,
})
export class Karusell {
  readonly etikett = input('Karusell');
  readonly berreMobil = input(false, { transform: booleanAttribute });

  private readonly spor = viewChild.required<ElementRef<HTMLUListElement>>('spor');
  protected readonly kanBla = signal(false);
  protected readonly kanTilbake = signal(false);
  protected readonly kanFram = signal(false);

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.oppdater();
      const observer = new ResizeObserver(() => this.oppdater());
      observer.observe(this.spor().nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected oppdater(): void {
    const el = this.spor().nativeElement;
    const maks = el.scrollWidth - el.clientWidth;
    this.kanBla.set(maks > 1);
    this.kanTilbake.set(el.scrollLeft > 1);
    this.kanFram.set(el.scrollLeft < maks - 1);
  }

  /** Blar om lag ei skjermbreidd fram eller tilbake. Snappinga legg kortet rett. */
  protected bla(retning: 1 | -1): void {
    const el = this.spor().nativeElement;
    const kort = el.querySelector('li');
    const steg = kort ? kort.getBoundingClientRect().width : el.clientWidth * 0.8;
    const tal = Math.max(1, Math.floor(el.clientWidth / steg));
    const roleg = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: retning * tal * steg, behavior: roleg ? 'auto' : 'smooth' });
  }
}
