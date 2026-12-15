/**
 * Kallene for kalenderabonnementet (#993, docs/personal-kalenderabonnement.md):
 * abonnementet den innloggede har i fagmiljøet, å lage det eller lagre nye
 * valg (med eller uten ny lenke), og å avslutte det. Databasen kontrollerer
 * tilgangen og valgene ved hvert kall og gir den hemmelige nøkkelen bare i
 * svaret der den lages; den lagres ingen andre steder enn i lenken brukeren
 * kopierer.
 */
import { lesAbonnementsvalg, type Abonnementsvalg } from '@delt/personal/kalenderabonnement'
import { kall } from '../kalender/api'
import { objekt, tekst } from '../kalender/data'

export interface Abonnement {
  valg: Abonnementsvalg
  opprettet: string
  lenkeLaget: string
  /** Sist en kalenderapp hentet det, eller `null`. */
  sistHentet: string | null
  /** Sist abonnementet ble lagret: sendes med neste lagring, som avvises (`PT409`) når det er endret siden. */
  endret: string
}

export interface Abonnementsstatus {
  /** Den innloggede er medarbeider i kalenderen (bare da er det noe å abonnere på). */
  medarbeider: boolean
  abonnement: Abonnement | null
}

function lesAbonnement(v: unknown): Abonnement | null {
  const o = objekt(v)
  const opprettet = tekst(o.opprettet)
  if (!opprettet) return null
  return { valg: lesAbonnementsvalg(o.valg), opprettet, lenkeLaget: tekst(o.lenkeLaget) ?? opprettet, sistHentet: tekst(o.sistHentet), endret: tekst(o.endret) ?? opprettet }
}

export const hentAbonnement = (fagmiljo: string): Promise<Abonnementsstatus> =>
  kall('personal_kalenderabonnement', { fagmiljo }, (v) => {
    const o = objekt(v)
    return { medarbeider: o.medarbeider === true, abonnement: lesAbonnement(o.abonnement) }
  })

/**
 * Lagrer valgene (og lager abonnementet første gang). Med `nyLenke`, og alltid første gang, er nøkkelen i svaret.
 * `lest` er abonnementet slik det ble lest (`null`: ingen); er det endret siden, for eksempel i et annet vindu,
 * avviser databasen lagringen (`Kalenderfeil` med `konflikt`).
 */
export const lagreAbonnement = (fagmiljo: string, valg: Abonnementsvalg, nyLenke: boolean, lest: Abonnement | null): Promise<{ abonnement: Abonnement; nokkel: string | null }> =>
  kall('personal_lagre_kalenderabonnement', { fagmiljo, valg, ny_lenke: nyLenke, forventet: lest?.endret ?? null }, (v) => {
    const o = objekt(v)
    const abonnement = lesAbonnement(o.abonnement)
    if (!abonnement) throw new Error('Abonnementet ble ikke lagret. Prøv igjen.')
    const nokkel = tekst(o.nokkel)
    return { abonnement, nokkel: nokkel && /^[0-9a-f]{64}$/.test(nokkel) ? nokkel : null }
  })

export const avsluttAbonnement = (fagmiljo: string): Promise<boolean> =>
  kall('personal_avslutt_kalenderabonnement', { fagmiljo }, (v) => objekt(v).avsluttet === true)

/** Adressen kalenderappene abonnerer på, på samme vert som appen. */
export const abonnementslenke = (nokkel: string, opphav = window.location.origin): string => `${opphav}/api/kalender/${nokkel}.ics`

/** Den samme adressen med `webcal:`, som åpner kalenderappen direkte (Apple Kalender, Outlook på PC). */
export const webcallenke = (lenke: string): string => lenke.replace(/^https?:/, 'webcal:')
