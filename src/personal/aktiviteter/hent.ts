/**
 * Lesingen av de felles aktivitetene for en flate (fanen, kalenderens
 * aktivitetsrad og panelene på forsiden, #701): forekomstene som angår den
 * innloggede i et tidsrom, ferske med dørklokken.
 *
 * - **Ferskt:** hentes på nytt når tidsrommet endres, når dørklokken ringer
 *   for aktivitetene (`slag` `aktiviteter`, samlet), og når dørklokken er
 *   koblet til (igjen), siden en endring imens ikke har ringt.
 * - **Fail-closed:** svarer databasen at aktivitetene ikke finnes (`P0002`:
 *   funksjonen er slått av, eller medlemskapet er avsluttet) eller nekter
 *   tilgangen (`42501`), skjules de med en gang, også det som ble vist før,
 *   og rettighetene hentes på nytt, så fanen og panelene forsvinner. Andre
 *   feil (nettet) vises som feil med «Prøv igjen».
 *   Kalenderen og planen berøres ikke.
 * - Et svar for et annet fagmiljø eller en annen innlogging vises aldri
 *   (`useLagretHenting` med konteksten).
 * - **Mellomlageret** (#898, `kalender/mellomlager.ts`): et tidsrom som alt er
 *   hentet i økten, vises med en gang, og hentes på nytt i bakgrunnen bare
 *   når det kan være endret. Feiler en slik henting, står det som vises, med
 *   `foreldet`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { delTidsrom } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { useOppdaterRettigheter } from '../../auth/rettigheter'
import { abonnerKalender, ringingen } from '../kalender/klokke'
import { gjeldendeVisning, lesDelen, merkEndret, naa, skrivDelen, useLagernokkel, useLagretHenting, type Lest } from '../kalender/mellomlager'
import { erBortfalt, hentAktiviteter } from './api'

/** Hvor lenge ringingene samles før en ny henting, så mange endringer på rad gir én. */
export const RINGEPAUSE_MS = 250

export type Aktivitetstilstand =
  | { status: 'laster' }
  | { status: 'feil'; melding: string; provIgjen: () => void }
  /** Aktivitetene finnes ikke for den innloggede: flaten viser ingenting. */
  | { status: 'skjult' }
  /**
   * `fra` og `til` er tidsrommet forekomstene ble hentet for: et annet enn det som er bedt om, mens det nye hentes.
   * `foreldet`: en ny henting av det samme feilet, så det som vises, kan være utdatert (#898).
   */
  | { status: 'klar'; forekomster: Aktivitetsforekomst[]; fra: IsoDate | null; til: IsoDate | null; foreldet: boolean }

interface Hentet {
  forekomster: Aktivitetsforekomst[]
  fra: IsoDate | null
  til: IsoDate | null
}

const SKJULT = Symbol('skjult')

/** Det lengste tidsrommet ett kall gir (`personal_aktiviteter`). */
export const MAKS_DAGER = 400

/**
 * Forekomstene fra og med `fra` til og med `til`, i kall på høyst
 * {@link MAKS_DAGER} dager. En forekomst over flere dager som går over en
 * grense, kommer med én gang.
 */
export async function hentTidsrom(fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Aktivitetsforekomst[]> {
  const svar = await Promise.all(delTidsrom(fra, til, MAKS_DAGER).map(([a, b]) => hentAktiviteter(fagmiljo, a, b)))
  const sett = new Set<string>()
  return svar.flat().filter((f) => !sett.has(f.id) && !!sett.add(f.id))
}

/**
 * Kaller `hent` på nytt når dørklokken ringer for aktivitetene i fagmiljøet,
 * eller når den er koblet til (igjen). Samler ringingene.
 */
export function useAktivitetsklokke(fagmiljo: string | null, hent: () => void): void {
  useEffect(() => {
    if (!fagmiljo) return
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const senere = () => {
      tidtaker ??= setTimeout(() => {
        tidtaker = null
        hent()
      }, RINGEPAUSE_MS)
    }
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: (_n, rad) => {
        if (ringingen(rad).slag === 'aktiviteter') senere()
      },
      vedStatus: (status) => {
        if (status === 'tilkoblet') senere()
      },
    })
    return () => {
      if (tidtaker) clearTimeout(tidtaker)
      stopp()
    }
  }, [fagmiljo, hent])
}

/** Henter rettighetene på nytt når lesingen er bortfalt (`erBortfalt`), så fanen og panelene forsvinner. */
export function useBortfalt(bortfalt: boolean): void {
  const oppdaterRettigheter = useOppdaterRettigheter()
  useEffect(() => {
    if (bortfalt) oppdaterRettigheter()
  }, [bortfalt, oppdaterRettigheter])
}

/**
 * Forekomstene som angår den innloggede fra og med `fra` til og med `til`, eller `null` for ingen henting.
 *
 * Mens et nytt tidsrom hentes, står det forrige som `klar` med sitt eget
 * `fra`/`til`. Feiler hentingen av det nye tidsrommet, er tilstanden `feil`
 * med «Prøv igjen», ikke det forrige tidsrommet som om det var det nye
 * (`useHenting` beholder ellers det gamle svaret ved en feil). En feil ved
 * en ny henting av det samme tidsrommet beholder det som står.
 */
export function useAktiviteter(fagmiljo: string | null, fra: IsoDate | null, til: IsoDate | null): Aktivitetstilstand & { hentPaNytt: () => Promise<boolean> } {
  const k = useLagernokkel(fagmiljo)
  // Tidsrommet som sist feilet, og feilen; nullstilles når en ny henting begynner.
  const [feilet, settFeilet] = useState<{ fra: IsoDate | null; til: IsoDate | null; melding: string } | null>(null)
  const tidsrom = useRef({ fra, til })
  tidsrom.current = { fra, til }
  const fraLager = useCallback((): Lest<Hentet> | null => {
    const { fra, til } = tidsrom.current
    const x = k && fra && til ? lesDelen<Aktivitetsforekomst[]>(k, null, 'aktiviteter', fra, til) : null
    return x && { verdi: { forekomster: x.verdi, fra, til }, fersk: x.fersk }
  }, [k])
  const hent = useCallback((): Promise<Hentet | typeof SKJULT> => {
    const { fra, til } = tidsrom.current
    settFeilet(null)
    if (!k || !fra || !til) return Promise.resolve({ forekomster: [], fra, til })
    // Visningen («Vis som») da hentingen begynte: er den byttet når svaret kommer, legges det ikke i lageret.
    const visning = gjeldendeVisning(k)
    const ved = naa()
    return hentTidsrom(k.fagmiljo, fra, til).then(
      (forekomster) => {
        skrivDelen(k, visning, 'aktiviteter', fra, til, forekomster, ved)
        return { forekomster, fra, til }
      },
      (feil: unknown) => {
        if (erBortfalt(feil)) return SKJULT
        settFeilet({ fra, til, melding: feil instanceof Error ? feil.message : String(feil) })
        return Promise.reject(feil)
      },
    )
  }, [k])
  const { tilstand, feilet: foreldet, hentPaNytt } = useLagretHenting<Hentet | typeof SKJULT>(
    k ? `${k.fagmiljo}:${k.bruker}` : null,
    fraLager,
    hent,
    `${fra}|${til}`,
  )
  useBortfalt(tilstand.status === 'klar' && tilstand.data === SKJULT)
  const igjen = useCallback(() => void hentPaNytt(), [hentPaNytt])
  useAktivitetsklokke(fagmiljo, igjen)
  // En henting flaten ber om (etter en egen endring), gjør det andre som er hentet, ugyldig.
  const endret = useCallback(() => {
    if (k) merkEndret(k, 'aktiviteter')
    return hentPaNytt()
  }, [k, hentPaNytt])
  return useMemo((): Aktivitetstilstand & { hentPaNytt: () => Promise<boolean> } => {
    if (tilstand.status === 'laster') return { status: 'laster', hentPaNytt: endret }
    if (tilstand.status === 'feil') return { status: 'feil', melding: tilstand.melding, provIgjen: igjen, hentPaNytt: endret }
    if (tilstand.data === SKJULT) return { status: 'skjult', hentPaNytt: endret }
    const { data } = tilstand
    const annetTidsrom = data.fra !== fra || data.til !== til
    if (annetTidsrom && feilet && feilet.fra === fra && feilet.til === til) return { status: 'feil', melding: feilet.melding, provIgjen: igjen, hentPaNytt: endret }
    return { status: 'klar', ...data, foreldet: foreldet && !annetTidsrom, hentPaNytt: endret }
  }, [tilstand, endret, igjen, feilet, foreldet, fra, til])
}

/** Henter på nytt når `endringer` øker (etter en lagring i flaten), i tillegg til dørklokken. */
export function useEtterEndring(endringer: number, hentPaNytt: () => Promise<boolean>): void {
  useEffect(() => {
    if (endringer) void hentPaNytt()
  }, [endringer, hentPaNytt])
}
