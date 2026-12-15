/**
 * Det visningen av nanomeldingene regner ut, uten React: navnene, hvilke
 * meldinger som henger sammen, tekstene i fanene og ved skrivefeltet, og hva
 * en lenke til Nanomol selv heter (docs/nanomeldinger.md, «Brukerflaten»).
 * Rene funksjoner, så de kan prøves for seg.
 */
import { kortnavn, visningsnavn, type Profilkort } from '@delt/profil'
import { PRODUKSJONSADRESSER } from '@delt/identitet'
import type { Analyttkatalog } from '../../domain/analyttkatalog'
import { fortolkningsnokkel, lesRute } from '../../domain/rute'
import type { Stoffregister } from '../../domain/stoffregister'
import type { Nanomelding, Nanoreaksjon, Nanosvar } from '../../nanomeldinger/modell'
import type { Nanosamtale } from '../../nanomeldinger/tilstand'
import { verktoyFor } from '../../verktoy/register'
import type { Ikonnavn } from '../ikon/register'
import { henger } from '../grupper/gruppechatvisning'

/** De to samtalene: fagmiljøets egen og den for hele Nanomol. */
export type Nanofane = 'lokal' | 'nasjonal'

/** Navnet på den nasjonale samtalen, i fanen og ved skrivefeltet. */
export const HELE_NANOMOL = 'Hele Nanomol'

/** Navnet en slettet konto står med. */
export const SLETTET_KONTO = 'Slettet bruker'

/** Så lenge må en melding ha stått synlig før den er lest. */
export const LEST_ETTER_MS = 800
/** Så stor del av meldingen må være synlig. */
export const LEST_ANDEL = 0.6

/** Flest uleste fanen viser som tall. */
const FLEST_I_FANEN = 99

/**
 * Navnene meldingene står med. I fagmiljøets samtale de korte (`kortnavn`:
 * fornavnet, og mer bare når to har det samme); i den nasjonale hele navnet,
 * for der kjenner ikke alle hverandre. Egne meldinger står som «Du».
 */
export function navnene(meldinger: readonly Nanomelding[], fane: Nanofane): (melding: Pick<Nanomelding, 'forfatter' | 'egen'>) => string {
  const andre = new Map<string, Profilkort>()
  for (const m of meldinger) if (m.forfatter && !m.egen) andre.set(m.forfatter.id, m.forfatter)
  const korte = fane === 'lokal' ? kortnavn(andre.values()) : null
  return ({ forfatter, egen }) => {
    if (egen) return 'Du'
    if (!forfatter) return SLETTET_KONTO
    return korte?.get(forfatter.id) ?? visningsnavn(forfatter)
  }
}

/** Navnet i sitatet over et svar: fornavnet, eller hele navnet når fornavnet mangler. */
export function sitatnavn(svar: Nanosvar, meg: string): string {
  if (!svar.forfatter) return SLETTET_KONTO
  if (svar.forfatter.id === meg) return 'Du'
  return svar.forfatter.first_name.trim() || visningsnavn({ ...svar.forfatter, username: '' })
}

/**
 * Meldingen står rett under den forrige fra samme avsender (`henger`), med
 * samme fagmiljø, og trenger ikke navnet på nytt.
 */
export function hengerSammen(forrige: Nanomelding | undefined, melding: Nanomelding): boolean {
  return henger(forrige, melding) && forrige?.fagmiljo === melding.fagmiljo
}

/** Hvem som har gitt reaksjonen: «Du, Kari Nordmann og Ola Hansen». */
export function reaksjonsnavn(reaksjon: Pick<Nanoreaksjon, 'min' | 'hvem'>): string {
  const navn = [...(reaksjon.min ? ['Du'] : []), ...reaksjon.hvem]
  if (navn.length <= 1) return navn[0] ?? ''
  return `${navn.slice(0, -1).join(', ')} og ${navn.at(-1)}`
}

/** «1 ulest», «12 uleste». */
export const ulestetekst = (antall: number): string => (antall === 1 ? '1 ulest' : `${antall} uleste`)

/** Tallet i fanen: «99+» over det. */
export const fanetall = (antall: number): string => (antall > FLEST_I_FANEN ? `${FLEST_I_FANEN}+` : String(antall))

/** Navnet på samtalen i fanen. */
export const samtalenavn = (fane: Nanofane, fagmiljo: string | null): string => (fane === 'lokal' ? (fagmiljo ?? 'Fagmiljøet') : HELE_NANOMOL)

/** Teksten i det tomme skrivefeltet: hvem meldingen går til. */
export const plassholder = (fane: Nanofane, fagmiljo: string | null): string =>
  fane === 'lokal' ? `Skriv til ${fagmiljo ?? 'fagmiljøet'} …` : 'Skriv til hele Nanomol …'

/** Linjen under skrivefeltet: hvem som ser meldingen, og hvor lenge. */
export const synlighet = (fane: Nanofane, fagmiljo: string | null): string =>
  fane === 'lokal' ? `Synlig for ${fagmiljo ?? 'fagmiljøet'} i sju dager.` : 'Synlig for alle i Nanomol i sju dager.'

/** Den eldste uleste klienten kjenner, eller `null` uten uleste. */
export function eldsteUleste(samtale: Pick<Nanosamtale, 'uleste'>): number | null {
  let eldste: number | null = null
  for (const nr of samtale.uleste) if (eldste === null || nr < eldste) eldste = nr
  return eldste
}

/**
 * Tallet på uleste over meldingen som står øverst i bildet (`toppNr`): de
 * klienten kjenner, og de som er eldre enn det som er hentet.
 */
export function ulesteOver(samtale: Pick<Nanosamtale, 'uleste' | 'ulesteAntall'>, toppNr: number | null): number {
  let kjente = 0
  for (const nr of samtale.uleste) if (toppNr !== null && nr < toppNr) kjente += 1
  return kjente + Math.max(0, samtale.ulesteAntall - samtale.uleste.size)
}

/** Tallet på uleste under meldingen som står nederst i bildet. */
export function ulesteUnder(samtale: Pick<Nanosamtale, 'uleste'>, bunnNr: number | null): number {
  if (bunnNr === null) return 0
  let antall = 0
  for (const nr of samtale.uleste) if (nr > bunnNr) antall += 1
  return antall
}

/** En lenke til et sted i Nanomol, med navnet stedet har. */
export interface Internlenke {
  /** Adressen i appen (`#/…`), så leseren blir på adressen hen er på. */
  til: string
  /** Navnet på fagsiden, verktøyet eller fortolkningen; `null` når stedet ikke har et navn leseren kan få. */
  navn: string | null
  ikon: Ikonnavn | null
}

/** Det som trengs for å gi en lenke til Nanomol navn: det leseren selv har tilgang til i appen. */
export interface Lenkekilder {
  /** Adressen appen står på nå (`location.origin`). */
  her: string
  register: Stoffregister | null
  katalog: Analyttkatalog | null
}

/**
 * Lenken når adressen går til Nanomol selv, ellers `null`. Navnet hentes fra
 * det leseren alt har i appen (stoffregisteret, verktøyene og analyttene i
 * eget fagmiljø), aldri fra meldingen, så en lenke gir ikke fra seg noe
 * leseren ikke kan se selv: uten treff står adressen som den er.
 */
export function internlenke(url: string, kilder: Lenkekilder): Internlenke | null {
  let adresse: URL
  try {
    adresse = new URL(url)
  } catch {
    return null
  }
  const egne: readonly string[] = [...PRODUKSJONSADRESSER, kilder.her]
  if (!egne.includes(adresse.origin) || (adresse.pathname !== '/' && adresse.pathname !== '')) return null
  const til = adresse.hash || '#/'
  const rute = lesRute(til, kilder.register ?? undefined, kilder.katalog ?? undefined)
  switch (rute.side) {
    case 'stoff': {
      const stoff = kilder.register?.status(rute.stoff) === 'papirkurv' ? undefined : kilder.register?.menystoff(rute.stoff)
      return { til, navn: stoff?.navn ?? null, ikon: stoff ? 'stoffregister' : null }
    }
    case 'verktoy': {
      const verktoy = verktoyFor(rute.verktoy)
      return { til, navn: verktoy?.navn ?? null, ikon: verktoy ? 'verktoy' : null }
    }
    case 'fortolkning': {
      const analytt = rute.analytt && !rute.rediger ? kilder.katalog?.fortolkninger.find((a) => fortolkningsnokkel(a.kode) === rute.analytt) : undefined
      return { til, navn: analytt ? `Fortolkning: ${analytt.navn}` : null, ikon: analytt ? 'interp' : null }
    }
    case 'ukjent':
      return null
    default:
      return { til, navn: null, ikon: null }
  }
}
