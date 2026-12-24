/**
 * De faste grensene for påvirkning på fagsidene, i seksjonen «Påvirkning av
 * kjøreevne» (`docs/faginnhold.md`). Tallene er forskriftens og står i
 * `src/data/faste-grenser.ts`.
 *
 * En side viser grensene for forbindelsene stoffet har i
 * forbindelsesregisteret (`src/data/forbindelser.ts`): stoffets egen først, så
 * metabolittene. Kodein har ingen egen grense, men omdannes til morfin, og
 * viser grensen for morfin med navnet på den.
 *
 * Alt her er rene funksjoner.
 */
import { FASTE_GRENSER, FORSKRIFT, GRENSEENHET, PROVEMATERIALE } from '../data/faste-grenser'
import type { Tekstkonsentrasjon } from '../enheter/konsentrasjon'
import { iSetning } from '../domain/names'
import { ramsOpp } from '../faginnhold/oppsummering'
import { ELEMENTTYPER, KJOREEVNEPANEL, lesKinetikk } from '../faginnhold/paneler'
import type { Automatiskekilder, Referanse } from '../faginnhold/referanser'
import type { Konsentrasjonsskriver } from '../faginnhold/riktekst'
import type { Tilleggstekst } from '../faginnhold/sok'
import type { Sideelement, Sidemodell } from '../faginnhold/stoffside'
import { FORBINDELSER, type Forbindelsesregister, type Forbindelsesrelasjon } from '../kjemi/forbindelser'
import { dato } from '../legemiddeldata/referanser'

export type Grensegruppe = 'benzodiazepiner' | 'cannabis' | 'ghb' | 'hallusinogener' | 'opioider' | 'sentralstimulerende'

/** En rad i vedlegg I. Grensene er forskriftens tall i {@link GRENSEENHET}, eller `null` når de ikke er fastsatt. */
export interface Forskriftsgrense {
  gruppe: Grensegruppe
  /** Nøkkelen til forbindelsen grensen gjelder (`src/data/forbindelser.ts`). */
  forbindelse: string
  /** Navnet i forskriften. */
  navn: string
  /** Straffbarhetsgrensen, svarende til 0,2 promille. */
  straffbar: string | null
  /** Straffeutmålingsgrensene, svarende til 0,5 og 1,2 promille. */
  promille05: string | null
  promille12: string | null
  /** Vedlegg II: faktoren konsentrasjonen ganges med når flere stoffer i gruppen summeres. */
  omregning?: { til: 'diazepam' | 'morfin'; faktor: string }
}

/** Grensene hver rad har, i forskriftens rekkefølge, med overskriften de vises under. */
export const GRENSENIVAER = [
  { felt: 'straffbar', tittel: 'Straffbarhetsgrense', promille: '0,2 promille' },
  { felt: 'promille05', tittel: 'Straffeutmåling', promille: '0,5 promille' },
  { felt: 'promille12', tittel: 'Straffeutmåling', promille: '1,2 promille' },
] as const satisfies readonly { felt: keyof Forskriftsgrense; tittel: string; promille: string }[]

export type Grensefelt = (typeof GRENSENIVAER)[number]['felt']

/** Kortet grensene står i. Fast kort i seksjonen, med den redaksjonelle teksten under grensene. */
export const GRENSEKORT = 'Faste grenser'
/** Nøkkelen kortet har når siden ikke har noen redaksjonell tekst i det. */
export const GRENSEKORT_ID = 'faste-grenser'

export const IKKE_FASTSATT = 'Ikke fastsatt'

/** Forklaringen forskriften gir til stjernen i vedlegg I. */
export const IKKE_FASTSATT_FORKLARING =
  'Straffeutmålingsgrensene er ikke fastsatt, fordi sammenhengen mellom konsentrasjonen i blodet og ulykkesrisiko eller prestasjonsforringelse er svært variabel eller dårlig dokumentert (vedlegg I).'

/** En grense slik siden viser den, og om den gjelder stoffet selv eller en metabolitt. */
export interface Sidegrense extends Forskriftsgrense {
  relasjon: Forbindelsesrelasjon
}

/**
 * Grensene siden med nøkkelen viser. En side som ikke har noen forbindelse i
 * registeret ennå, viser grensen for forbindelsen med samme nøkkel.
 */
export function grenserFor(
  stoff: string,
  register: Forbindelsesregister = FORBINDELSER,
  grenser: readonly Forskriftsgrense[] = FASTE_GRENSER,
): Sidegrense[] {
  const perForbindelse = new Map(grenser.map((g) => [g.forbindelse, g]))
  const forbindelser = register.forStoff(stoff)
  const nokler: { nokkel: string; relasjon: Forbindelsesrelasjon }[] =
    forbindelser.length > 0
      ? forbindelser.map((f) => ({ nokkel: f.nokkel, relasjon: f.stoffer.find((s) => s.stoff === stoff)!.relasjon }))
      : [{ nokkel: stoff, relasjon: 'selve_stoffet' }]
  return nokler.flatMap(({ nokkel, relasjon }) => {
    const grense = perForbindelse.get(nokkel)
    return grense ? [{ ...grense, relasjon }] : []
  })
}

/** Det redaksjonelle kortet «Faste grenser» på siden, når det finnes. Grensene står da øverst i det. */
export function finnGrensekort(modell: Pick<Sidemodell, 'paneler'>): Sideelement | undefined {
  return modell.paneler
    .get(KJOREEVNEPANEL)
    ?.find((e) => e.elementtype === ELEMENTTYPER.kinetikk && lesKinetikk(e.data).tittel === GRENSEKORT)
}

/** Grensen som en konsentrasjon siden kan vise i leserens måleenhet, eller `null` når den ikke er fastsatt. */
export function grensekonsentrasjon(grense: Forskriftsgrense, felt: Grensefelt): Tekstkonsentrasjon | null {
  const verdi = grense[felt]
  return verdi === null ? null : { verdi, enhet: GRENSEENHET, forbindelse: grense.forbindelse }
}

/** Setningen når siden bare viser grensen for et annet stoff: at stoffet på siden ikke har noen egen. */
export function utenEgenGrense(grenser: readonly Sidegrense[], stoffnavn: string): string | null {
  if (grenser.length === 0 || grenser.some((g) => g.relasjon === 'selve_stoffet')) return null
  const navn = grenser.map((g) => iSetning(g.navn))
  return `Forskriften har ingen egen grense for ${iSetning(stoffnavn)}. ${
    navn.length === 1 ? `Grensen gjelder ${navn[0]}, som er en metabolitt.` : `Grensene gjelder metabolittene ${ramsUt(navn)}.`
  }`
}

const ramsUt = (navn: readonly string[]) => (navn.length < 2 ? (navn[0] ?? '') : `${navn.slice(0, -1).join(', ')} og ${navn.at(-1)}`)

/** Omregningsfaktorene fra vedlegg II for grensene siden viser, én setning per stoff det regnes om til. */
export function omregningstekster(grenser: readonly Forskriftsgrense[]): string[] {
  return (['diazepam', 'morfin'] as const).flatMap((til) => {
    const faktorer = grenser.flatMap((g) => (g.omregning?.til === til ? [`${iSetning(g.navn)} ${g.omregning.faktor}`] : []))
    return faktorer.length > 0
      ? [`Omregningsfaktor til ${til} når flere ${til === 'morfin' ? 'opioider' : 'benzodiazepiner og lignende'} summeres (vedlegg II): ${ramsUt(faktorer)}.`]
      : []
  })
}

/** Det det lukkede kortet viser: straffbarhetsgrensene, i leserens måleenhet, og at de gjelder fullblod. */
export function grenseoppsummering(grenser: readonly Forskriftsgrense[], skriv: Konsentrasjonsskriver): string {
  const deler = grenser.flatMap((g) => {
    const k = grensekonsentrasjon(g, 'straffbar')
    return k ? [`${g.navn} ${skriv(k)}`] : []
  })
  return deler.length > 0 ? `Straffbarhetsgrense i ${PROVEMATERIALE}: ${ramsOpp(deler)}` : ''
}

/**
 * Tekstene søkene finner i grensene: stoffene og tallene. `kort` er kortet de
 * står i: det redaksjonelle når siden har det, ellers {@link GRENSEKORT_ID}.
 */
export function grensesoketekster(
  grenser: readonly Forskriftsgrense[],
  kort: string | null,
  skriv: Konsentrasjonsskriver,
): Tilleggstekst[] {
  if (grenser.length === 0) return []
  const id = kort ?? GRENSEKORT_ID
  const legg = (felt: Tilleggstekst['felt'], tekst: string): Tilleggstekst => ({
    panel: KJOREEVNEPANEL,
    element: { id, tittel: GRENSEKORT },
    detaljkort: id,
    felt,
    tekst,
  })
  return [
    // Det redaksjonelle kortet har alt overskriften i søket.
    ...(kort === null ? [legg('overskrift', GRENSEKORT)] : []),
    ...grenser.map((g) => {
      const tall = GRENSENIVAER.map(({ felt }) => {
        const k = grensekonsentrasjon(g, felt)
        return k ? skriv(k) : IKKE_FASTSATT
      })
      return legg('verdi', `${g.navn}: ${tall.join(' · ')}`)
    }),
  ]
}

/* --- Kilden ------------------------------------------------------------------ */

export const LOVDATA = 'Lovdata'
export const FORSKRIFT_KILDE = 'lovdata:faste-grenser'

/** Når tallene sist ble kontrollert mot forskriften, som dato på norsk. */
export const grensekontroll = (): string => dato(FORSKRIFT.kontrollert) ?? FORSKRIFT.kontrollert

/** Forskriften i referansefeltet til seksjonen, når siden viser grenser. */
export function grensereferanser(grenser: readonly Forskriftsgrense[]): Automatiskekilder {
  if (grenser.length === 0) return { referanser: [] }
  const referanse: Referanse = {
    id: FORSKRIFT_KILDE,
    tittel: `${FORSKRIFT.tittel} (${FORSKRIFT.id})`,
    forfattere: FORSKRIFT.utgiver,
    aar: FORSKRIFT.aar,
    lenke: FORSKRIFT.lenke,
    automatisk: { kilde: LOVDATA, opphav: `Grenser fra vedlegg I og II, sist endret ${dato(FORSKRIFT.sist_endret)}, sist kontrollert ${grensekontroll()}` },
  }
  return { referanser: [referanse], panelreferanser: { [KJOREEVNEPANEL]: [FORSKRIFT_KILDE] } }
}
