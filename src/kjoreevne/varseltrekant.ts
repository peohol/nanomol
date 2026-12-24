/**
 * Varseltrekanten på fagsidene, i seksjonen «Påvirkning av kjøreevne»: hvilke
 * av preparatene siden er koblet til, FEST oppgir at har merket
 * (`ProduktInfo/Varseltrekant`, `docs/legemiddeldata.md`).
 *
 * FEST har ikke opplysningen for de fleste uregistrerte preparatene. At den
 * mangler, er noe annet enn at preparatet er uten merke, og de to skilles
 * overalt her.
 *
 * Alt her er rene funksjoner.
 */
import { iSetning } from '../domain/names'
import { alfabetisk, KJOREEVNEPANEL } from '../faginnhold/paneler'
import type { Automatiskekilder } from '../faginnhold/referanser'
import type { Tilleggstekst } from '../faginnhold/sok'
import type { Legemiddelutvalg } from '../legemiddeldata/lesing'
import { samleVarseltrekant, type Preparatvisning } from '../legemiddeldata/preparatmodell'
import { FEST_KILDE, festkilde } from '../legemiddeldata/referanser'

export const VARSELKORT = 'Varseltrekant'
export const VARSELKORT_ID = 'varseltrekant'

export interface Merketpreparat {
  navn: string
  /** De andre virkestoffene når alle preparatene med navnet er kombinasjoner: merket kan da komme av dem. */
  kombinasjon: string[]
}

export interface Varseltrekantvisning {
  /** Preparatene FEST oppgir at har varseltrekant, alfabetisk. */
  merket: Merketpreparat[]
  /** Preparatnavnene FEST uttrykkelig oppgir at ikke har det. */
  umerket: string[]
  /** Antallet preparatnavn FEST ikke har opplysningen for. */
  ukjent: number
}

/** Visningen for preparatene på siden, eller `null` når ingen av dem er merket; da vises ingenting. */
export function byggVarseltrekant({ preparater }: Pick<Preparatvisning, 'preparater'>): Varseltrekantvisning | null {
  const perNavn = new Map<string, { navn: string; merke: boolean | null; kombinasjoner: string[][] }>()
  for (const p of preparater.values()) {
    const nokkel = p.navn.toLocaleLowerCase('nb')
    const rad = perNavn.get(nokkel) ?? perNavn.set(nokkel, { navn: p.navn, merke: null, kombinasjoner: [] }).get(nokkel)!
    rad.merke = samleVarseltrekant(rad.merke, p.varseltrekant)
    if (p.varseltrekant) rad.kombinasjoner.push(p.kombinasjon)
  }
  const rader = [...perNavn.values()].sort((a, b) => alfabetisk(a.navn, b.navn))
  const merket = rader.filter((r) => r.merke === true)
  if (merket.length === 0) return null
  return {
    merket: merket.map(({ navn, kombinasjoner }) => ({
      navn,
      kombinasjon: kombinasjoner.every((k) => k.length > 0) ? [...new Set(kombinasjoner.flat())].map(iSetning) : [],
    })),
    umerket: rader.filter((r) => r.merke === false).map((r) => r.navn),
    ukjent: rader.filter((r) => r.merke === null).length,
  }
}

/** «Sobril» eller «Paralgin forte (med paracetamol)». */
export function merketnavn({ navn, kombinasjon }: Merketpreparat): string {
  return kombinasjon.length > 0 ? `${navn} (med ${kombinasjon.join(', ')})` : navn
}

/** Det det lukkede kortet viser: hvor mange preparater som er merket, og aldri mer enn FEST sier om de andre. */
export function varseltrekantoppsummering({ merket }: Varseltrekantvisning): string {
  return `${merket.length} ${merket.length === 1 ? 'preparat' : 'preparater'} merket med varseltrekant`
}

/** Tekstene søket på siden finner: overskriften og de merkede preparatene. */
export function varseltrekantsoketekster(visning: Varseltrekantvisning | null): Tilleggstekst[] {
  if (!visning) return []
  const legg = (felt: Tilleggstekst['felt'], tekst: string): Tilleggstekst => ({
    panel: KJOREEVNEPANEL,
    element: { id: VARSELKORT_ID, tittel: VARSELKORT },
    detaljkort: VARSELKORT_ID,
    felt,
    tekst,
  })
  return [legg('overskrift', VARSELKORT), ...visning.merket.map((p) => legg('verdi', merketnavn(p)))]
}

/** FEST i referansefeltet til seksjonen, når siden viser varseltrekanten. */
export function varseltrekantreferanser(visning: Varseltrekantvisning | null, utvalg: Legemiddelutvalg | null): Automatiskekilder {
  if (!visning || !utvalg) return { referanser: [] }
  return { referanser: [festkilde(utvalg)], panelreferanser: { [KJOREEVNEPANEL]: [FEST_KILDE] } }
}
