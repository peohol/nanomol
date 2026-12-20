/**
 * Sendekøen for egne meldinger, felles for gruppechatten, direktemeldingene
 * (`src/gruppechat/kontroller.ts`) og nanomeldingene
 * (`src/nanomeldinger/kontroller.ts`).
 *
 * - En melding som sendes, står som ventende til databasen har svart.
 * - Meldingene sendes én om gangen, i den rekkefølgen de ble skrevet, med en
 *   `klient_id` som gjør at et nytt forsøk aldri gir en melding til.
 * - En sending som ikke går, står som feilet med grunnen, og kan prøves igjen
 *   (samme `klient_id`) eller forkastes.
 * - Køen hører til runden den ble stilt i (`vakt`): det som står i køen når
 *   kontrolleren stoppes, sendes ikke av den køen, og svaret på sendingen som
 *   var underveis, leses ikke. Det ventende står hos kontrolleren, og det som
 *   ikke er bekreftet, sendes på nytt når den startes igjen (`gjenoppta`).
 *   Ingen vet om den første sendingen kom fram; databasen gir den samme
 *   meldingen for samme `klient_id`. Det som har ventet lenge
 *   (`GJENOPPTAS_INNEN_MS`), sendes ikke av seg selv: det står som ikke sendt,
 *   så brukeren selv velger om en gammel melding skal ut nå.
 *
 * Køen eier ikke de ventende meldingene: de står i kontrollerens tilstand,
 * der flettingen også tar dem ut når meldingen kommer en annen vei
 * (`ubekreftede` i `src/gruppechat/tilstand.ts`). Meldingsteksten skrives
 * aldri i logger.
 */
import { feiltekst } from './livssyklus'

/** Så gammel kan en ubekreftet melding være og likevel sendes av seg selv når kontrolleren startes igjen. */
export const GJENOPPTAS_INNEN_MS = 10 * 60_000
/** Det som står ved en melding som har ventet for lenge til å sendes av seg selv. */
export const IKKE_SENDT = 'Samtalen ble lukket før meldingen var sendt.'

/** Det køen trenger av en ventende melding. */
export interface Sending {
  klient_id: string
  sendt_kl: string
  status: 'sender' | 'feilet'
  /** Feilen fra databasen, på norsk, når sendingen feilet. */
  feil: string | null
}

export interface Sendekovalg<V extends Sending, M> {
  /** En vakt for runden som går nå (`Livssyklus.vakt`). */
  vakt: () => () => boolean
  /** Om det kan sendes nå: kontrolleren står og har hentet samtalen. */
  klar: () => boolean
  /** De ventende i samtalen, slik de står nå. */
  ventende: (samtale: string) => readonly V[]
  settVentende: (samtale: string, ventende: V[]) => void
  /** Sender meldingen; løftet avvises med feilen når det ikke går. */
  send: (samtale: string, ventende: V) => Promise<M>
  /** Svaret fra databasen, i runden sendingen ble gjort i. Meldingen tas ut av de ventende etterpå. */
  vedSvar: (samtale: string, melding: M) => void
  /**
   * Feilen fra sendingen, i runden den ble gjort i, før meldingen merkes som
   * feilet. `true` når det ventende ikke skal røres (samtalen er stengt).
   */
  vedFeil?: (feil: unknown) => boolean
}

export interface Sendeko<V extends Sending> {
  /** Legger meldingen blant de ventende og stiller den i køen. */
  leggTil: (samtale: string, ventende: V) => void
  /** Sender en feilet melding en gang til, med samme `klient_id`. */
  provIgjen: (samtale: string, klientId: string) => void
  /** Tar en feilet melding ut av de ventende. */
  forkast: (samtale: string, klientId: string) => void
  /** En ny runde: køen fra forrige runde venter ingen på. */
  nullstill: () => void
  /**
   * Stiller det som ikke er bekreftet sendt i samtalene, i køen igjen, i den
   * rekkefølgen det ble skrevet. Det som alt står i køen, stilles ikke en gang
   * til, og det som har ventet lenger enn `GJENOPPTAS_INNEN_MS` (målt mot
   * `na`, klokken `sendt_kl` er satt etter), merkes som ikke sendt.
   */
  gjenoppta: (samtaler: readonly string[], na?: number) => void
}

export function lagSendeko<V extends Sending, M>(valg: Sendekovalg<V, M>): Sendeko<V> {
  let kjede: Promise<void> = Promise.resolve()
  /** Det som står i køen i runden som går (`klient_id`), så ingenting stilles der to ganger. */
  let iKoen = new Set<string>()

  const finn = (samtale: string, klientId: string) => valg.ventende(samtale).find((v) => v.klient_id === klientId)

  /** Endrer den ventende meldingen, eller tar den ut med `null`. */
  const oppdater = (samtale: string, klientId: string, endring: Pick<Sending, 'status' | 'feil'> | null) => {
    const ventende = valg.ventende(samtale)
    valg.settVentende(samtale, endring ? ventende.map((v) => (v.klient_id === klientId ? { ...v, ...endring } : v)) : ventende.filter((v) => v.klient_id !== klientId))
  }

  const sendNa = async (samtale: string, klientId: string) => {
    const v = finn(samtale, klientId)
    if (!v || !valg.klar()) return
    const gjelder = valg.vakt()
    try {
      const melding = await valg.send(samtale, v)
      if (!gjelder()) return
      valg.vedSvar(samtale, melding)
      oppdater(samtale, klientId, null)
    } catch (feil) {
      if (!gjelder() || valg.vedFeil?.(feil)) return
      // Kan den alt ha kommet med endringene, er den ikke lenger ventende.
      if (finn(samtale, klientId)) oppdater(samtale, klientId, { status: 'feilet', feil: feiltekst(feil) })
    }
  }

  const iKo = (samtale: string, klientId: string) => {
    const gjelder = valg.vakt()
    const koen = iKoen
    koen.add(klientId)
    kjede = kjede.then(() => (gjelder() ? sendNa(samtale, klientId) : undefined)).finally(() => void koen.delete(klientId))
  }

  return {
    leggTil: (samtale, ventende) => {
      valg.settVentende(samtale, [...valg.ventende(samtale), ventende])
      iKo(samtale, ventende.klient_id)
    },
    provIgjen: (samtale, klientId) => {
      if (!valg.klar() || finn(samtale, klientId)?.status !== 'feilet') return
      oppdater(samtale, klientId, { status: 'sender', feil: null })
      iKo(samtale, klientId)
    },
    forkast: (samtale, klientId) => {
      if (finn(samtale, klientId)?.status === 'feilet') oppdater(samtale, klientId, null)
    },
    nullstill: () => {
      kjede = Promise.resolve()
      iKoen = new Set()
    },
    gjenoppta: (samtaler, na = Date.now()) => {
      samtaler
        .flatMap((samtale) => valg.ventende(samtale).flatMap((v) => (v.status === 'sender' && !iKoen.has(v.klient_id) ? [{ samtale, v }] : [])))
        .sort((a, b) => a.v.sendt_kl.localeCompare(b.v.sendt_kl))
        .forEach(({ samtale, v }) => {
          if (na - Date.parse(v.sendt_kl) > GJENOPPTAS_INNEN_MS) oppdater(samtale, v.klient_id, { status: 'feilet', feil: IKKE_SENDT })
          else iKo(samtale, v.klient_id)
        })
    },
  }
}
