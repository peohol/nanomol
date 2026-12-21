/**
 * Inngangen til personalfunksjonene (OUSFAR Personal, docs/personal.md §8.3
 * og §8.8): hvem som ser dem, sidene i Personal og menyvalgene under
 * «Personal».
 *
 * Personalfunksjonene vises bare i fagmiljøet den innloggede arbeider i, og
 * bare når hen har funksjonen `personal` der (`public.mine_funksjoner()`,
 * funksjonsbryterne i #598). Under utprøvingen er det bare systemarkitekter
 * som selv er aktive medlemmer av fagmiljøet (K-SKJ-1), i Sandkasse og i
 * den skjermede piloten (trinn A, docs/personal-pilot.md). For alle andre
 * finnes ingenting: ingen meny, og adressen er nøyaktig som en ukjent
 * adresse (K-SKJ-2). Koden til sidene ligger i `src/personal/` og hentes
 * bare når den vises for noen med tilgang (K-SKJ-8); ingenting utenfor den
 * mappa importerer den, unntatt den ene lastingen i `src/sidekode.ts`.
 *
 * Dette er et grensesnitt, ikke en kontroll. Databasen svarer «Finnes ikke.»
 * på hvert kall fra den som ikke har funksjonen (`personal.krev_tilgang`,
 * K-SKJ-3).
 */
import { useEffect } from 'react'
import { klient } from './auth/klient'
import { harFunksjon, type Fagmiljoreferanse, type Rettigheter } from './auth/rettigheter'
import type { Ikonnavn } from './components/ikon/register'
import type { Menypunkt } from './components/meny/menytre'
import { adresse, personaladresse, ukjent, type Personalfane, type Rute } from './domain/rute'
import { lagDeltTilstand } from './hooks/deltTilstand'

/** Nøkkelen til personalfunksjonen i katalogen over funksjoner (`public.funksjoner`). */
export const PERSONALFUNKSJON = 'personal'

/** Funksjonen for de felles aktivitetene i fagmiljøet (#701), i tillegg til `personal`. */
export const AKTIVITETSFUNKSJON = 'personal-aktiviteter'

/** Funksjonen for kalenderabonnementet (#993), i tillegg til `personal`. */
export const ABONNEMENTSFUNKSJON = 'personal-kalenderabonnement'

/** Funksjonen for ferieplanleggingen (#1041), i tillegg til `personal`. */
export const FERIEFUNKSJON = 'personal-ferie'

/** Funksjonen for vaktforespørslene, «Gi bort vakten» og «Bytt vakt» (#1242), i tillegg til `personal`. */
export const FORESPORSELFUNKSJON = 'personal-vaktforesporsler'

/**
 * Handlingene i kalenderen som avgjør hvilke sider en rolle ser: navnene i
 * `Permission` (`@delt/personal/types`) og `personal.kan` i databasen, og
 * `manageVacation`, som ingen rolle gir: bare utpekingen som ferieansvarlig
 * (`personal.har_handling`, docs/personal.md §6.6).
 */
export type Sidehandling = 'view' | 'createActivity' | 'editCalendar' | 'editPeople' | 'editRules' | 'manageVacation'

export interface Personalsidedefinisjon {
  id: Personalfane
  navn: string
  /** Ikonet i menyen og i fanerekken. */
  ikon: Ikonnavn
  /** Handlingen rollen må ha i kalenderen for å se siden. */
  krever: Sidehandling
  /** En funksjon i fagmiljøet siden krever i tillegg til `personal`. */
  funksjon?: string
}

/**
 * Sidene i Personal, i rekkefølgen de står i fanerekken og i menyen under
 * «Personal», og hvem som ser hver av dem (#925). Fanene i
 * `src/personal/faner.tsx` legger innholdet til; en ny side er én oppføring
 * her, ett ledd i `PERSONALFANER` (`src/domain/rute.ts`) og innholdet der.
 *
 * Det er et grensesnitt, ikke en kontroll: hver kommando kontrollerer rollen
 * og funksjonen på nytt på serveren (K-TIL-2).
 */
export const PERSONALSIDER: readonly Personalsidedefinisjon[] = [
  { id: 'kalender', navn: 'Kalender', ikon: 'kalender', krever: 'view' },
  { id: 'min-plan', navn: 'Min plan', ikon: 'minevakter', krever: 'view' },
  { id: 'aktiviteter', navn: 'Aktiviteter', ikon: 'aktiviteter', krever: 'createActivity', funksjon: AKTIVITETSFUNKSJON },
  { id: 'vaktfordeling', navn: 'Vaktfordeling', ikon: 'vaktfordeling', krever: 'editCalendar' },
  { id: 'ferie', navn: 'Ferie', ikon: 'parasoll', krever: 'manageVacation', funksjon: FERIEFUNKSJON },
  { id: 'medarbeidere', navn: 'Medarbeidere', ikon: 'grupper', krever: 'editPeople' },
  { id: 'regler', navn: 'Regler', ikon: 'regler', krever: 'editRules' },
]

/** Handlingene sidene krever, uten gjentakelser: det menyen spør databasen om. */
const SIDEHANDLINGER = [...new Set(PERSONALSIDER.map((s) => s.krever))]

/**
 * Sidene den innloggede ser i fagmiljøet, med handlingene rollen har i
 * kalenderen (`kan`) og funksjonene i fagmiljøet. Fanerekken og menyen viser
 * de samme.
 */
export function synligeSider(r: Rettigheter, fagmiljo: string, kan: (handling: Sidehandling) => boolean): Personalsidedefinisjon[] {
  return PERSONALSIDER.filter((s) => kan(s.krever) && (!s.funksjon || harFunksjon(r, s.funksjon, fagmiljo)))
}

/**
 * Fagmiljøet personalfunksjonene gjelder: det den innloggede arbeider i, når
 * hen har funksjonen der, ellers `null`. Har hen funksjonen bare i et annet
 * fagmiljø, vises ingenting før hen bytter til det (K-TIL-1).
 */
export function personalfagmiljo(r: Rettigheter): Fagmiljoreferanse | null {
  const fagmiljo = r.arbeidsfagmiljo
  return fagmiljo && harFunksjon(r, PERSONALFUNKSJON, fagmiljo.id) ? fagmiljo : null
}

/**
 * Rettighetene uten personalfunksjonen, når databasen har svart at
 * kalenderen ikke finnes for den innloggede, før de nye rettighetene er
 * hentet (K-SKJ-2). Uten funksjonen er de de samme.
 */
export function utenPersonal(r: Rettigheter): Rettigheter {
  return r.funksjoner.some((f) => f.funksjon === PERSONALFUNKSJON)
    ? { ...r, funksjoner: r.funksjoner.filter((f) => f.funksjon !== PERSONALFUNKSJON) }
    : r
}

/**
 * Ruten slik appen viser den: en personalside er en ukjent adresse for den
 * som ikke har funksjonen, med adressen slik den sto (K-SKJ-2). Alt som
 * følger ruten — siden, tittelen, menyen, diskusjonene og meldingen om en ny
 * versjon — ser da det samme som for en adresse appen ikke kjenner.
 */
export function synligRute(rute: Rute, fagmiljo: Fagmiljoreferanse | null, bytte: Fagmiljoreferanse | null = null): Rute {
  if (rute.side !== 'personal') return rute
  const synlig = rute.fagmiljo && rute.fagmiljo !== fagmiljo?.id ? bytte?.id === rute.fagmiljo : fagmiljo
  return synlig ? rute : ukjent(adresse(rute))
}

/**
 * Fagmiljøet en adresse i Personal fra et varsel gjelder (`#/personal/kalender/dag/<dato>/<fagmiljø>`,
 * P6), når det ikke er det personalfunksjonene gjelder nå: brukeren får
 * tilbud om å bytte til det, og ser kalenderen der først etter byttet, som
 * databasen kontrollerer. Bare når hen fortsatt kan velge fagmiljøet og har
 * funksjonen der; ellers `null`, og adressen er ukjent (K-SKJ-2), også når
 * medlemskapet er avsluttet.
 */
export function kalenderbytte(r: Rettigheter, rute: Rute): Fagmiljoreferanse | null {
  if (rute.side !== 'personal' || !rute.fagmiljo || rute.fagmiljo === personalfagmiljo(r)?.id) return null
  const fagmiljo = r.velgbareFagmiljoer.find((f) => f.id === rute.fagmiljo)
  return fagmiljo && harFunksjon(r, PERSONALFUNKSJON, fagmiljo.id) ? fagmiljo : null
}

/**
 * Handlingene rollen har i kalenderen i fagmiljøet, slik databasen sist sa
 * det: fra personalsiden, som får rollen med grunnlaget, eller fra menyen
 * selv (`usePersonalvalg`). Bare i minnet; en annen innlogging eller et
 * annet fagmiljø spør på nytt.
 */
type Personalhandlinger = { fagmiljo: string; kan: readonly string[] } | null
const handlinger = lagDeltTilstand<Personalhandlinger>(
  null,
  (a, b) => a?.fagmiljo === b?.fagmiljo && a?.kan.length === b?.kan.length && !!a?.kan.every((h, i) => b?.kan[i] === h),
)

/** Personalsiden melder handlingene rollen har, når grunnlaget er hentet (også etter et valg i «Vis som»). */
export function meldPersonalhandlinger(fagmiljo: string, kan: (handling: Sidehandling) => boolean): void {
  handlinger.sett({ fagmiljo, kan: SIDEHANDLINGER.filter(kan) })
}

/** Spør databasen hvilke av handlingene sidene krever, rollen har (`public.personal_kan`). Feiler det, står det som var. */
async function hentPersonalhandlinger(fagmiljo: string): Promise<void> {
  const { data, error } = await klient().rpc('personal_kan', { fagmiljo, handlinger: SIDEHANDLINGER })
  if (!error && Array.isArray(data)) handlinger.sett({ fagmiljo, kan: data.filter((h): h is string => typeof h === 'string') })
}

/**
 * Valgene under «Personal» i hovedmenyen (#606, #925): sidene den innloggede
 * ser, som i fanerekken. Uten funksjonen er lista tom, og grenen «Personal»
 * vises ikke (`rensNiva`). Hvilke sider rollen gir, spør menyen databasen om
 * når fagmiljøet er kjent og hver gang menyen åpnes; til svaret er kommet,
 * står sidene alle ser. Står brukeren alt i Personal, bytter et valg side
 * uten en ny oppføring i historikken, så tilbake går ut av Personal.
 */
export function usePersonalvalg(r: Rettigheter, rute: Rute, apen: boolean): Menypunkt[] {
  const fagmiljo = personalfagmiljo(r)?.id
  useEffect(() => {
    if (fagmiljo) void hentPersonalhandlinger(fagmiljo).catch(() => undefined)
  }, [fagmiljo])
  useEffect(() => {
    if (fagmiljo && apen) void hentPersonalhandlinger(fagmiljo).catch(() => undefined)
  }, [fagmiljo, apen])
  const kjent = handlinger.bruk()
  return fagmiljo ? personalvalg(r, rute, kjent?.fagmiljo === fagmiljo ? kjent.kan : ['view']) : []
}

/** Valgene under «Personal» med handlingene rollen har (`kan`). */
export function personalvalg(r: Rettigheter, rute: Rute, kan: readonly string[]): Menypunkt[] {
  const fagmiljo = personalfagmiljo(r)
  if (!fagmiljo) return []
  const her = rute.side === 'personal'
  return synligeSider(r, fagmiljo.id, (h) => kan.includes(h)).map((s) => ({
    id: s.id,
    navn: s.navn,
    ikon: s.ikon,
    adresse: personaladresse(s.id),
    gjeldende: her && rute.fane === s.id,
    erstatt: her,
  }))
}
