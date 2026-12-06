/**
 * E-postadressene kontoene logger inn med (#731, docs/innlogging.md).
 *
 * Modulen leses både av appen i nettleseren og av Edge-funksjonene, slik at
 * klient og server aldri kan mene ulike ting om hva en gyldig adresse er.
 * Databasen håndhever de samme reglene i `intern.epost_er_gyldig()`; endres
 * de her, må de endres der også (src/__tests__/engangskode.test.ts).
 *
 * Bevisst strengere enn standarden: små bokstaver, tall og de vanligste
 * skilletegnene, slik adressene i helsevesenet faktisk ser ut. En adresse
 * som ikke passer, er heller en skrivefeil enn en reell adresse.
 */
import { INTERN_AUTH_DOMENE, erGyldigBrukernavn } from './brukernavn.ts'

/** Domenet adressene til OUS-ansatte har. */
export const OUS_DOMENE = 'ous-hf.no'

const MONSTER = /^[a-z0-9]+([._%+-][a-z0-9]+)*@[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*\.[a-z]{2,}$/

/** Små bokstaver uten omkringliggende mellomrom. Alltid kjørt før validering. */
export function normaliserEpost(raatekst: string): string {
  return raatekst.trim().toLowerCase()
}

/**
 * Feilen med adressen, i vanlig språk, eller `null` når den er gyldig.
 * Forventer en normalisert adresse.
 */
export function epostFeil(epost: string): string | null {
  if (epost === '') return 'Skriv inn en e-postadresse.'
  if (epost.length < 6 || epost.length > 254 || !MONSTER.test(epost)) return 'Skriv inn en gyldig e-postadresse.'
  const [lokal = '', domene = ''] = epost.split('@')
  if (lokal.length > 64) return 'Skriv inn en gyldig e-postadresse.'
  if (domene === INTERN_AUTH_DOMENE) return 'Skriv inn en gyldig e-postadresse.'
  return null
}

/** Sant når adressen er normalisert og gyldig. */
export function erGyldigEpost(epost: string): boolean {
  return epostFeil(epost) === null
}

/**
 * Den utledede OUS-adressen til et brukernavn (`peohol` → `peohol@ous-hf.no`).
 * Bare et forslag ved overgangen: det er den første engangskoden som viser at
 * brukeren rår over postkassen.
 */
export function ousAdresse(brukernavn: string): string {
  if (!erGyldigBrukernavn(brukernavn)) throw new Error('Ugyldig brukernavn.')
  return `${brukernavn}@${OUS_DOMENE}`
}

/**
 * Et forslag til brukernavn av adressen: delen før @, slik brukernavnene til
 * OUS-ansatte er laget. `null` når den delen ikke kan være et brukernavn.
 */
export function brukernavnForslag(epost: string): string | null {
  const lokal = normaliserEpost(epost).split('@')[0] ?? ''
  return erGyldigBrukernavn(lokal) ? lokal : null
}
