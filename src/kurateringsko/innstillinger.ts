/**
 * Innstillingene for kurateringskøen (`docs/kurateringsko.md`). Endres i en
 * PR til main; arbeidsflyten bruker alltid det som står her på main.
 */
import type { Modus } from './modell'

export interface Koinnstillinger {
  /** Flest kurateringer som kan være reservert samtidig. PR-er som venter på gjennomgang, teller ikke. */
  maks_aktive: number
  /**
   * Et nytt stoff gis ut bare når færre kurateringsgrener enn dette venter på
   * kontrolløren. Rettinger og avbrutte kurateringer gis ut uansett, og før et
   * nytt stoff.
   */
  maks_til_kontroll: number
  /** Hvor lenge en reservasjon varer uten at den fornyes. */
  reservasjon_minutter: number
  /** Lengst en reservasjon kan fornyes til, regnet fra den ble gjort. */
  maks_reservasjon_timer: number
  /** Etter så mange forsøk uten publisert kuratering blokkeres stoffet til et menneske har sett på det. */
  maks_forsok: number
  /** Hvor lenge et stoff venter etter en feil før det kan reserveres igjen. */
  ventetid_etter_feil_minutter: number
  /** Modiene køen gir ut. `evidensovervaking` legges til når kuratoren skal se etter ny kunnskap på kuraterte sider. */
  aktive_modi: readonly Modus[]
  /** De novo-runden som gjelder. Økes for å kuratere alle sidene de novo på nytt. */
  de_novo_runde: number
  /** Dager fra kunnskapsgrensen til evidensovervåkningen er forfalt. */
  evidensovervaking_dager: number
  /**
   * Dager fra en gren med kontrollpunkter sikkerhetsfilteret stoppet, er
   * publisert, til stoffet gis ut til `oppfolging`. Et nytt forsøk rett etter
   * et stopp ville som regel stoppes igjen.
   */
  oppfolging_ventetid_dager: number
  /** Hvor ofte stoffene og tallene leses fra databasen. */
  maling_timer: number
  /** Øktgrener uten aktiv reservasjon slettes etter så mange dager. */
  okt_slettes_etter_dager: number
  /** Stoffer som skal først, i denne rekkefølgen, når de er klare. */
  forrang: readonly string[]
  /** Gi bare ut stoffene i `forrang` (og kurateringer som fortsettes), f.eks. mens en pilot pågår. */
  bare_forrang: boolean
  /** Stoffer køen ikke gir ut. */
  utelatt: readonly string[]
  /** Vektene i prioriteringen (se `prioriter` i `ko.ts`). */
  vekter: {
    gjenoppta: number
    forrang: number
    aldri_kuratert: number
    de_novo: number
    alder_per_aar: number
    manglende_innhold: number
    uten_kilde: number
    faa_referanser: number
    oppfolging: number
  }
  /** Færre referanser enn dette regnes som svak dokumentasjon. */
  faa_referanser: number
}

export const INNSTILLINGER: Koinnstillinger = {
  // Kuratortråden arbeider gjennom flere stoffer i samme økt (avgjort av
  // fagansvarlig 07.12.2026). Bremsen som verner flyten mot kontrolløren, er
  // `maks_til_kontroll`, ikke denne.
  maks_aktive: 3,
  // Nok til at kontrolløren alltid har noe, få nok til at en feil som går igjen
  // oppdages før den spres (docs/kurateringsgrener-fremdrift.md, fase F3).
  maks_til_kontroll: 5,
  reservasjon_minutter: 180,
  maks_reservasjon_timer: 24,
  maks_forsok: 3,
  ventetid_etter_feil_minutter: 360,
  aktive_modi: ['de_novo'],
  // Runde 1 var den første de novo-piloten (citalopram, gjennom migrasjonene).
  // Runde 2 er den første i kurateringsgrenene, gjennom hele registeret.
  de_novo_runde: 2,
  evidensovervaking_dager: 180,
  oppfolging_ventetid_dager: 7,
  maling_timer: 20,
  // En økt varer noen timer, og en med aktiv reservasjon beholdes uansett.
  okt_slettes_etter_dager: 2,
  // Piloten for kurateringsgrenene (citalopram, lurasidon, GHB) er bestått
  // (docs/kurateringsgrener-fremdrift.md, fase F); de novo-runden går gjennom
  // hele registeret i prioritetsrekkefølge.
  forrang: [],
  bare_forrang: false,
  // En fagside laget for å prøve appen, ikke en monografi.
  utelatt: ['teststoff'],
  vekter: {
    gjenoppta: 1000,
    forrang: 500,
    aldri_kuratert: 100,
    de_novo: 50,
    alder_per_aar: 100,
    manglende_innhold: 100,
    uten_kilde: 50,
    faa_referanser: 20,
    // Foran et nytt stoff (de novo gir 350 eller mer for et som aldri er kuratert), etter forrang og det som fortsettes.
    oppfolging: 400,
  },
  faa_referanser: 5,
}
