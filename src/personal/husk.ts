/**
 * Stedet brukeren sist var i Personal (#925): siden, og på hver side det som
 * sier hvor hen var, som visningen og datoen i kalenderen. Går brukeren ut av
 * Personal, til en fagside eller tilbake til forsiden, og inn igjen, kommer
 * hen dit hen var.
 *
 * Det huskes i fanen (`sessionStorage`) for den innloggede og fagmiljøet, så
 * lenge fanen er åpen, også når siden lastes på nytt. En annen bruker i samme
 * fane ser ikke det. Bare plassen huskes, aldri innhold fra kalenderen. Kan
 * fanen ikke lagre (privat modus e.l.), huskes det så lenge koden er lastet.
 */
import { useCallback, useEffect, type Dispatch, type SetStateAction } from 'react'
import { useBevart, type Bevaringsform } from '../oppdatering/Bevaring'
import { useBrukerId } from './kalender/mellomlager'

const PREFIKS = 'personal.sist'

/** Det som er husket i fanen, når lagringen ikke kan brukes. */
const iMinnet = new Map<string, string>()

function lagret(nokkel: string): string | null {
  try {
    return sessionStorage.getItem(nokkel)
  } catch {
    return iMinnet.get(nokkel) ?? null
  }
}

function lagre(nokkel: string, tekst: string): void {
  iMinnet.set(nokkel, tekst)
  try {
    sessionStorage.setItem(nokkel, tekst)
  } catch {
    // Privat nettlesermodus e.l.: det huskes i minnet.
  }
}

const nokkelFor = (bruker: string, navn: string) => `${PREFIKS}/${bruker}/${navn}`

/** Verdien som er husket under `navn` for brukeren, når den har samme form som `start` (eller `form` kan lese den). */
export function husket<T>(bruker: string | null, navn: string, start: T, form?: Bevaringsform<T>): T | undefined {
  if (!bruker) return undefined
  const tekst = lagret(nokkelFor(bruker, navn))
  if (tekst === null) return undefined
  let verdi: unknown
  try {
    verdi = JSON.parse(tekst)
  } catch {
    return undefined
  }
  if (form) return form.les(verdi)
  if (start === null || start === undefined) return verdi as T
  return typeof verdi === typeof start && verdi !== null ? (verdi as T) : undefined
}

/** Husker `verdi` under `navn` for brukeren. */
export function husk<T>(bruker: string | null, navn: string, verdi: T, form?: Bevaringsform<T>): void {
  if (bruker) lagre(nokkelFor(bruker, navn), JSON.stringify(form ? form.lagre(verdi) : verdi))
}

/**
 * Som `useBevart` (tas vare på når appen oppdateres), men verdien huskes også
 * når siden forlates, og kommer tilbake neste gang brukeren går inn i
 * Personal (se over). For det som sier hvor brukeren var, ikke for vinduer og
 * utkast.
 */
export function useHusket<T>(navn: string, start: T | (() => T), form?: Bevaringsform<T>): [T, Dispatch<SetStateAction<T>>] {
  const bruker = useBrukerId()
  const [verdi, sett] = useBevart<T>(
    navn,
    () => {
      const utgangspunkt = typeof start === 'function' ? (start as () => T)() : start
      return husket(bruker, navn, utgangspunkt, form) ?? utgangspunkt
    },
    form,
  )
  useEffect(() => husk(bruker, navn, verdi, form), [bruker, navn, verdi, form])
  return [verdi, sett]
}

/** Siden brukeren sist var på i Personal i fagmiljøet. */
export function useSisteSide<T extends string>(fagmiljo: string): [les: () => T | undefined, husk: (side: T) => void] {
  const bruker = useBrukerId()
  const navn = `${fagmiljo}/side`
  return [
    useCallback(() => husket<string>(bruker, navn, '') as T | undefined, [bruker, navn]),
    useCallback((side: T) => husk(bruker, navn, side), [bruker, navn]),
  ]
}

/** Glemmer alt som er husket i fanen, for alle brukere (testene, mellom to tester). */
export function glemHusket(): void {
  iMinnet.clear()
  try {
    for (const nokkel of Object.keys(sessionStorage)) if (nokkel.startsWith(`${PREFIKS}/`)) sessionStorage.removeItem(nokkel)
  } catch {
    // Uten lagring er det bare minnet.
  }
}
