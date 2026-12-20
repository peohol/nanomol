/**
 * Livssyklusen til en kontroller for en åpen samtale (gruppechatten og
 * direktemeldingene i `src/gruppechat/kontroller.ts`, nanomeldingene i
 * `src/nanomeldinger/kontroller.ts`): runden den står i, og det som holder
 * den oppdatert mens den står åpen.
 *
 * - **Runden** øker ved hver start og stopp. Alt som venter på et svar, tar en
 *   vakt først (`vakt`) og spør den etterpå, så et svar fra en tidligere runde
 *   overses: det hører til en visning som er lukket, eller en tilgang som er
 *   tatt.
 * - **Oppkoblingen** er den samme for alle: dørklokken, livstegnet mens fanen
 *   er synlig, fanen som blir synlig igjen, og nettet som kommer og går. Alt
 *   tas ned ved stopp.
 *
 * Uten React og uten kjennskap til hva som hentes; kontrolleren sier hva som
 * skal skje.
 */
import type { Dorklokkevalg } from '../gruppechat/dorklokke'
import type { Chatstatus, Tilkobling } from '../gruppechat/modell'

/** Feilen på norsk, slik databasen ga den, eller den felles teksten. */
export const feiltekst = (feil: unknown): string => (feil instanceof Error && feil.message ? feil.message : 'Noe gikk galt. Prøv igjen.')

const erSynlig = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
const erPaNett = () => typeof navigator === 'undefined' || navigator.onLine !== false

/** Tilkoblingen slik visningen skal se den: brutt uten tilgang, uten nett eller etter en henting som feilet. */
export function tilkoblingen(t: { status: Chatstatus; nettfeil: boolean; kanal: Tilkobling }): Tilkobling {
  return t.status === 'ingen_tilgang' || t.nettfeil || !erPaNett() ? 'frakoblet' : t.kanal
}

export interface Oppkobling extends Dorklokkevalg {
  /** Setter opp dørklokken; gir funksjonen som tar den ned. */
  abonner: (valg: Dorklokkevalg) => () => void
  /** Så ofte går livstegnet, i millisekunder. */
  livstegnMs: number
  /** Livstegnet gikk mens fanen var synlig, eller fanen ble synlig igjen. */
  vedSynlig: () => void
  vedPaNett: () => void
  vedAvNett: () => void
}

export interface Livssyklus {
  /** Sant mellom start og stopp. */
  aktiv: () => boolean
  /** En vakt for runden som går nå: sann til kontrolleren stoppes eller startes på nytt. */
  vakt: () => () => boolean
  /** Gjør `f` bare om runden fortsatt er den som gikk da funksjonen ble laget. */
  iRunden: <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => void
  /** Starter en ny runde og kobler opp, når kontrolleren ikke står. Alt i oppkoblingen kalles bare i den runden. */
  start: (oppkobling: Oppkobling) => void
  /** Avslutter runden og tar ned oppkoblingen. */
  stopp: () => void
}

export function lagLivssyklus(): Livssyklus {
  let runde = 0
  let aktiv = false
  let rydd: (() => void)[] = []

  const vakt = () => {
    const min = runde
    return () => aktiv && runde === min
  }
  const iRunden = <A extends unknown[]>(f: (...a: A) => void) => {
    const gjelder = vakt()
    return (...a: A) => {
      if (gjelder()) f(...a)
    }
  }

  const stopp = () => {
    aktiv = false
    runde += 1
    for (const f of rydd) f()
    rydd = []
  }

  const start = (o: Oppkobling) => {
    aktiv = true
    runde += 1

    rydd.push(o.abonner({ vedRinging: iRunden(o.vedRinging), vedStatus: iRunden(o.vedStatus) }))

    const naarSynlig = iRunden(() => {
      if (erSynlig()) o.vedSynlig()
    })
    const paNett = iRunden(o.vedPaNett)
    const avNett = iRunden(o.vedAvNett)
    const livstegn = setInterval(naarSynlig, o.livstegnMs)
    // Uten nettleser (kontrollene i det lokale testmiljøet) er det bare livstegnet og dørklokken.
    const dok = typeof document === 'undefined' ? null : document
    const vindu = typeof window === 'undefined' ? null : window
    dok?.addEventListener('visibilitychange', naarSynlig)
    vindu?.addEventListener('online', paNett)
    vindu?.addEventListener('offline', avNett)
    rydd.push(() => {
      clearInterval(livstegn)
      dok?.removeEventListener('visibilitychange', naarSynlig)
      vindu?.removeEventListener('online', paNett)
      vindu?.removeEventListener('offline', avNett)
    })
  }

  return { aktiv: () => aktiv, vakt, iRunden, start, stopp }
}
