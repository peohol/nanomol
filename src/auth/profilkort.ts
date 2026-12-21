/**
 * Profilkortene (navn og bilde) til dem appen viser, hentet etter id når de
 * trengs og holdt i ett felles minne for hele fanen (#530).
 *
 * Før hentet hver visning alle profilene den innloggede kan se, i ett kall.
 * Databasen gir høyst `max_rows` rader (1 000), så med flere profiler manglet
 * resten, og de fikk navnet «Noen». Nå slås hver person opp etter id:
 *
 * - En visning slår opp personene den viser (`useProfiloppslag`). En id som
 *   ikke er kjent, eller som ble hentet for lenge siden, legges i kø, og køen
 *   sendes samlet like etter, i biter (`IDER_PER_KALL`). Visningene tegnes på
 *   nytt når svaret kommer.
 * - Den samme personen hentes ikke på nytt av neste visning så lenge kortet
 *   er ferskt (`HUSKES_MS`). Et eldre kort vises mens det hentes på nytt.
 * - Tilgangen er den samme som før: databasen (RLS på `profiles`) avgjør hvem
 *   den innloggede får se. En person den ikke får se, huskes som ukjent.
 * - Minnet glemmes når kontoen i fanen skifter (`vedOktskifte`).
 */
import { useMemo, useSyncExternalStore } from 'react'
import { visningsnavn, type Profilkort } from '@delt/profil'
import { hentProfilkortFor } from './api'
import { useProfil } from './okt'
import { oktvakt, vedOktskifte } from './oktskifte'

/** Hvor lenge et hentet kort er ferskt. Navn og bilde endres sjelden. */
export const HUSKES_MS = 5 * 60_000

/** Høyst så mange ider per kall: holder adressen kort og svaret godt under `max_rows`. */
export const IDER_PER_KALL = 100

/** Hvor lenge køen samler ider før den sendes, så visninger som tegnes nesten samtidig, deler kall. */
export const SAMLES_MS = 20

interface Kjent {
  /** `null`: finnes ikke, eller den innloggede får ikke se den. */
  kort: Profilkort | null
  tid: number
}

const kjente = new Map<string, Kjent>()
const underveis = new Set<string>()
let ko = new Set<string>()
let planlagt: ReturnType<typeof setTimeout> | null = null
const lyttere = new Set<() => void>()
/** Økes for hvert svar, så visningene vet at de skal tegnes på nytt. */
let versjon = 0

function meld(): void {
  versjon++
  for (const lytter of lyttere) lytter()
}

function lytt(lytter: () => void): () => void {
  lyttere.add(lytter)
  return () => lyttere.delete(lytter)
}

const lesVersjon = () => versjon

/** Glemmer alt, som når kontoen skifter. */
export function glemProfilkort(): void {
  kjente.clear()
  underveis.clear()
  ko = new Set()
  if (planlagt !== null) clearTimeout(planlagt)
  planlagt = null
  meld()
}

vedOktskifte(glemProfilkort)

/** Kortet til `id` slik det er kjent nå: `undefined` når det ikke er hentet ennå. */
export function kjentProfilkort(id: string): Profilkort | null | undefined {
  return kjente.get(id)?.kort
}

/** Ber om kortene til `ider` som ikke er kjent og ferske eller alt underveis. */
export function beOmProfilkort(ider: Iterable<string>, naa = Date.now()): void {
  for (const id of ider) {
    if (underveis.has(id) || ko.has(id)) continue
    const k = kjente.get(id)
    if (k && naa - k.tid < HUSKES_MS) continue
    ko.add(id)
  }
  if (ko.size && planlagt === null) planlagt = setTimeout(send, SAMLES_MS)
}

function send(): void {
  planlagt = null
  const ider = [...ko]
  ko = new Set()
  const gjelder = oktvakt()
  for (let i = 0; i < ider.length; i += IDER_PER_KALL) {
    const bit = ider.slice(i, i + IDER_PER_KALL)
    for (const id of bit) underveis.add(id)
    hentProfilkortFor(bit)
      .then(
        (kort) => {
          if (!gjelder()) return
          const tid = Date.now()
          const etterId = new Map(kort.map((k) => [k.id, k]))
          for (const id of bit) kjente.set(id, { kort: etterId.get(id) ?? null, tid })
          meld()
        },
        // En feil huskes ikke: neste visning som trenger kortene, prøver igjen.
        () => undefined,
      )
      .finally(() => {
        if (gjelder()) for (const id of bit) underveis.delete(id)
      })
  }
}

/** Et oppslag i profilkortene etter id, som et `Map`. */
export interface Profiloppslag {
  get(id: string): Profilkort | undefined
}

/**
 * Oppslaget for en visning: gir kortet når det er kjent, og ber om det
 * ellers. Visningen tegnes på nytt når nye kort kommer, og oppslaget er da
 * et nytt objekt, så det kan stå i avhengighetene til `useMemo`.
 */
export function useProfiloppslag(): Profiloppslag {
  const v = useSyncExternalStore(lytt, lesVersjon, lesVersjon)
  return useMemo(() => {
    // `v` er med så oppslaget blir nytt for hvert svar.
    void v
    return {
      get(id: string) {
        beOmProfilkort([id])
        return kjente.get(id)?.kort ?? undefined
      },
    }
  }, [v])
}

/** Alle kortene som er kjent, til profilbildene (`useAvatarlenker`). Ny liste bare når nye kort er kommet. */
export function useKjenteProfilkort(): Profilkort[] {
  const v = useSyncExternalStore(lytt, lesVersjon, lesVersjon)
  return useMemo(() => {
    void v
    return [...kjente.values()].flatMap((k) => (k.kort ? [k.kort] : []))
  }, [v])
}

/**
 * Navnet til en person etter id (`visningsnavn`), for en visning som bare
 * trenger navnet; `ukjent` til kortet er hentet, eller når den innloggede ikke
 * får se personen. Den innloggede selv er alltid kjent.
 */
export function useNavneoppslag(ukjent: string): (id: string) => string {
  const meg = useProfil()
  const profiler = useProfiloppslag()
  return useMemo(
    () => (id: string) => {
      if (id === meg.id) return visningsnavn(meg)
      const p = profiler.get(id)
      return p ? visningsnavn(p) : ukjent
    },
    [meg, profiler, ukjent],
  )
}
