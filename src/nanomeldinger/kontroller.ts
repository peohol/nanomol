/**
 * Nanomeldingene mens panelet står åpent: åpningen, dørklokken,
 * gjenoppkobling, livstegn, sending, reaksjoner, lesing og levetid, for den
 * lokale og den nasjonale samtalen under ett (docs/nanomeldinger.md,
 * «Sanntiden»). Kontrolleren er uten React, så den kan prøves med falske
 * kall og en falsk kanal; `useNanomeldinger` er det tynne laget visningen
 * bruker.
 *
 * Reglene:
 * - Åpningen gir de nyeste meldingene i begge samtalene. Eldre hentes på
 *   forespørsel.
 * - Dørklokken, ny tilkobling, synlig fane, nettet tilbake og livstegnet hvert
 *   45. sekund fører alle til samme henting: det som er nytt i begge
 *   samtalene i ett kall, én henting om gangen. Tallet på uleste i fanen som
 *   ikke vises, følger derfor med.
 * - Svarer databasen at den innloggede ikke leser en samtale lenger, åpnes
 *   alt på nytt; uten aktivt medlemskap er panelet stengt og tømt.
 * - Egne meldinger sendes én om gangen, i den rekkefølgen de ble skrevet,
 *   med en `klient_id` som gjør at et nytt forsøk aldri gir en melding til.
 *   En sending som ikke var bekreftet da panelet ble lukket, sendes på nytt
 *   med samme `klient_id` når det åpnes igjen.
 * - En side med eldre meldinger som er lest før noe samtalen alt har fått med
 *   seg, hentes på nytt i stedet for å flettes inn.
 * - En melding fjernes når levetiden er ute, etter serverens klokke, uten å
 *   vente på noe svar.
 * - Lesingen merkes med en gang her, og skrives samlet til databasen like
 *   etter.
 *
 * Meldingsteksten skrives aldri i logger.
 */
import type { Abonner, Kanalstatus } from '../gruppechat/dorklokke'
import { IngenTilgang } from '../gruppechat/kall'
import type { Chatstatus, Tilkobling } from '../gruppechat/modell'
import type { Nanosending } from './kall'
import {
  NANOGRENSER,
  type Formatspenn,
  type Nanoapning,
  type Nanoendringer,
  type Nanofagmiljo,
  type Nanogrenser,
  type Nanomelding,
  type Nanoside,
  type Nanosvar,
  type Nanotilstand,
  type Nanouleste,
} from './modell'
import {
  altLest,
  dekker,
  eldsteNr,
  fraSide,
  medEldre,
  medEndringer,
  medMelding,
  medUleste,
  nesteUtlop,
  tarEldre,
  utenMelding,
  utenUleste,
  utenUtgatte,
  type Nanosamtale,
  type Nanoventende,
} from './tilstand'

/** Hvor ofte endringene hentes uten hendelser, mens panelet står åpent og synlig. */
export const LIVSTEGN_MS = 45_000
/** Meldinger per side. */
export const SIDESTORRELSE = 40
/** Så lenge samles det som er sett, før det skrives til databasen. */
export const LESEPAUSE_MS = 400
/** Flest sider som hentes for å nå en eldre melding. */
const FLEST_SIDER = 12
/** Flest forsøk på en side med eldre meldinger når samtalen endrer seg mens den hentes. */
const FLEST_SIDEFORSOK = 3

export interface Nanoavhengigheter {
  apne: (antall: number) => Promise<Nanoapning>
  les: (samtale: string, forNr: number | null, antall: number) => Promise<Nanoside>
  endringer: (tilstand: readonly Nanotilstand[]) => Promise<Nanoendringer>
  send: (samtale: string, sending: Nanosending) => Promise<Nanomelding>
  endre: (melding: string, tekst: string, format: Formatspenn[]) => Promise<Nanomelding>
  slett: (melding: string) => Promise<void>
  reager: (melding: string, emoji: string) => Promise<Nanomelding>
  merkLest: (samtale: string, nr: readonly number[] | null) => Promise<Nanouleste>
  abonner: Abonner
  nyKlientId: () => string
}

/** Det som skrives i en ny melding. */
export interface Nanoutkast {
  tekst: string
  format: Formatspenn[]
  svarTil: Nanosvar | null
}

/** Det visningen får fra `useNanomeldinger()`. */
export interface Nanomeldinger {
  status: Chatstatus
  /** Feilen når `status` er `'feil'`. */
  feil: string | null
  tilkobling: Tilkobling
  /** Fagmiljøet den lokale samtalen hører til. */
  fagmiljo: Nanofagmiljo | null
  /** `null` når den innloggede ikke selv er medlem av fagmiljøet. */
  lokal: Nanosamtale | null
  nasjonal: Nanosamtale | null
  grenser: Nanogrenser
  /** Serverens klokke nå, i millisekunder. */
  na: () => number
  hentEldre: (samtale: string) => Promise<void>
  /** Henter eldre meldinger til meldingen med nummeret står i lista. */
  hentTil: (samtale: string, nr: number) => Promise<void>
  /** Sender meldingen; den står som ventende til databasen har svart. */
  send: (samtale: string, utkast: Nanoutkast) => void
  provIgjen: (samtale: string, klientId: string) => void
  forkast: (samtale: string, klientId: string) => void
  /** Kaster med feilen på norsk når det ikke går. */
  endre: (melding: string, tekst: string, format: Formatspenn[]) => Promise<void>
  slett: (melding: string) => Promise<void>
  reager: (melding: string, emoji: string) => Promise<void>
  /** Merker meldingene med numrene sett. */
  merkLest: (samtale: string, nr: readonly number[]) => void
  merkAlleLest: (samtale: string) => Promise<void>
  /** Prøver åpningen på nytt etter en feil. */
  provPaNytt: () => void
}

export interface Nanokontroller {
  /** Det visningen ser nå. Samme objekt så lenge ingenting er endret. */
  hent: () => Nanomeldinger
  /** Kaller `lytter` ved hver endring; gir tilbake funksjonen som slutter å lytte. */
  lytt: (lytter: () => void) => () => void
  start: () => void
  stopp: () => void
  /** Glemmer alt som er hentet. */
  tom: () => void
}

type Plass = 'lokal' | 'nasjonal'
const PLASSER: readonly Plass[] = ['lokal', 'nasjonal']

interface Indre {
  status: Chatstatus
  feil: string | null
  kanal: Tilkobling
  /** Siste henting feilet; tilkoblingen vises som brutt til en henting lykkes. */
  nettfeil: boolean
  fagmiljo: Nanofagmiljo | null
  lokal: Nanosamtale | null
  nasjonal: Nanosamtale | null
  grenser: Nanogrenser
}

const START: Indre = {
  status: 'laster',
  feil: null,
  kanal: 'kobler_til',
  nettfeil: false,
  fagmiljo: null,
  lokal: null,
  nasjonal: null,
  grenser: NANOGRENSER,
}

const feiltekst = (feil: unknown): string => (feil instanceof Error && feil.message ? feil.message : 'Noe gikk galt. Prøv igjen.')
const somFeil = (feil: unknown): Error => (feil instanceof Error ? feil : new Error(feiltekst(feil)))
const erSynlig = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
const erPaNett = () => typeof navigator === 'undefined' || navigator.onLine !== false
/** Den lengste ventetiden en tidtaker tar. */
const LENGSTE_VENT = 2 ** 31 - 1

export function lagNanokontroller(avh: Nanoavhengigheter): Nanokontroller {
  let t: Indre = START
  let utsnitt: Nanomeldinger | null = null
  const lyttere = new Set<() => void>()

  /** Øker ved hver start og stopp; svar fra en tidligere runde overses. */
  let runde = 0
  let aktiv = false
  let rydd: (() => void)[] = []

  let apner = false
  let synker = false
  let synkIgjen = false
  let sendekjede: Promise<void> = Promise.resolve()
  /** Serverens klokke minus enhetens. */
  let klokkeavvik = 0
  let utlopstid: ReturnType<typeof setTimeout> | null = null
  /** Det som er sett og ikke skrevet til databasen ennå, per samtale. */
  const lesteko = new Map<string, Set<number>>()
  let lesetid: ReturnType<typeof setTimeout> | null = null
  let lestSkrives = false

  const na = () => Date.now() + klokkeavvik
  const stillKlokka = (tid: string) => {
    const server = Date.parse(tid)
    if (!Number.isNaN(server)) klokkeavvik = server - Date.now()
  }

  const sett = (endring: Partial<Indre>) => {
    t = { ...t, ...endring }
    utsnitt = null
    planleggUtlop()
    for (const lytter of [...lyttere]) lytter()
  }

  const plassFor = (samtale: string): Plass | null => PLASSER.find((p) => t[p]?.id === samtale) ?? null
  const plassMed = (melding: string): Plass | null => PLASSER.find((p) => t[p]?.meldinger.some((m) => m.id === melding)) ?? null
  /** Bytter samtalen med ID-en ut med det `f` gir, når den finnes og noe er endret. */
  const iSamtale = (samtale: string, f: (s: Nanosamtale) => Nanosamtale) => {
    const plass = plassFor(samtale)
    const s = plass && t[plass]
    if (!plass || !s) return
    const ny = f(s)
    if (ny !== s) sett({ [plass]: ny })
  }

  /** Gjør `f` bare om runden fortsatt er den samme. */
  const iRunden = <A extends unknown[]>(f: (...a: A) => void) => {
    const min = runde
    return (...a: A) => {
      if (aktiv && runde === min) f(...a)
    }
  }

  /* --- Levetiden ------------------------------------------------------------ */

  const fjernUtgatte = () => {
    const tid = na()
    const endring: Partial<Indre> = {}
    for (const p of PLASSER) {
      const s = t[p]
      const ny = s && utenUtgatte(s, tid, t.grenser)
      if (s && ny !== s) endring[p] = ny
    }
    if (Object.keys(endring).length === 0) return false
    sett(endring)
    return true
  }

  function planleggUtlop() {
    if (utlopstid) clearTimeout(utlopstid)
    utlopstid = null
    if (!aktiv) return
    const neste = PLASSER.map((p) => nesteUtlop(t[p], t.grenser)).filter((n): n is number => n !== null)
    if (neste.length === 0) return
    const om = Math.min(...neste) - na()
    utlopstid = setTimeout(
      iRunden(() => {
        // Serveren teller de uleste på nytt uten de utgåtte.
        if (fjernUtgatte()) void synk()
        else planleggUtlop()
      }),
      Math.min(Math.max(om, 0) + 250, LENGSTE_VENT),
    )
  }

  /* --- Åpning og henting ---------------------------------------------------- */

  const stengUte = (feil: unknown) => {
    sett({ ...START, status: 'ingen_tilgang', feil: feiltekst(feil), kanal: t.kanal })
    lesteko.clear()
    frigjor()
  }

  const apne = async () => {
    if (!aktiv || apner) return
    apner = true
    const min = runde
    try {
      const svar = await avh.apne(SIDESTORRELSE)
      if (!aktiv || runde !== min) return
      stillKlokka(svar.tid)
      sett({
        status: 'klar',
        feil: null,
        nettfeil: false,
        fagmiljo: svar.fagmiljo,
        grenser: svar.grenser,
        lokal: svar.lokal && fraSide(svar.lokal, t.lokal),
        nasjonal: fraSide(svar.nasjonal, t.nasjonal),
      })
      fjernUtgatte()
    } catch (feil) {
      if (!aktiv || runde !== min) return
      if (feil instanceof IngenTilgang) return stengUte(feil)
      sett(t.status === 'klar' ? { nettfeil: true } : { status: 'feil', feil: feiltekst(feil), nettfeil: true })
      return
    } finally {
      if (runde === min) apner = false
    }
    // Det som skjedde mens åpningen ble lest og abonnementet ble satt opp.
    if (t.kanal === 'tilkoblet') void synk()
  }

  const fornySamtale = async (samtale: string, min: number) => {
    const side = await avh.les(samtale, null, SIDESTORRELSE)
    if (aktiv && runde === min) iSamtale(samtale, (s) => fraSide(side, s))
  }

  /** Henter det som er nytt i begge samtalene, til det ikke er mer. */
  const synk = async (): Promise<void> => {
    if (!aktiv || t.status === 'ingen_tilgang') return
    if (t.status !== 'klar') {
      if (t.status === 'feil') return apne()
      return
    }
    if (synker) {
      synkIgjen = true
      return
    }
    synker = true
    const min = runde
    try {
      do {
        synkIgjen = false
        const tilstand = PLASSER.flatMap((p) => {
          const s = t[p]
          return s ? [{ samtale: s.id, etter: s.sisteEndring, fra_nr: s.flereEldre ? eldsteNr(s) : null }] : []
        })
        const svar = await avh.endringer(tilstand)
        if (!aktiv || runde !== min) return
        stillKlokka(svar.tid)
        let apnePaNytt = false
        for (const e of svar.samtaler) {
          const fraNr = tilstand.find((x) => x.samtale === e.samtale)?.fra_nr ?? null
          if (!e.tilgang) apnePaNytt = true
          else if (e.forny) await fornySamtale(e.samtale, min)
          else
            iSamtale(e.samtale, (s) => {
              // Eldre meldinger er lagt foran mens svaret var underveis: det hentes en gang til, med alt.
              if (!dekker(s, fraNr)) synkIgjen = true
              return medEndringer(s, e, fraNr)
            })
          if (!aktiv || runde !== min) return
        }
        fjernUtgatte()
        if (t.nettfeil) sett({ nettfeil: false })
        // Tilgangen er endret (medlemskapet, eller fagmiljøet det arbeides i): alt leses på nytt.
        if (apnePaNytt) {
          sett({ lokal: null })
          await apne()
        }
      } while (synkIgjen && aktiv && runde === min)
    } catch (feil) {
      if (!aktiv || runde !== min) return
      if (feil instanceof IngenTilgang) stengUte(feil)
      else sett({ nettfeil: true })
    } finally {
      if (runde === min) synker = false
    }
  }

  const vedKanal = (status: Kanalstatus) => {
    sett({ kanal: status })
    if (status === 'tilkoblet') void synk()
  }

  const vedRinging = (sisteEndring: number | null, rad?: Record<string, unknown> | null) => {
    const id = typeof rad?.id === 'string' ? rad.id : null
    const plass = id ? plassFor(id) : null
    const s = plass && t[plass]
    if (s && sisteEndring !== null && sisteEndring <= s.sisteEndring) return
    void synk()
  }

  const frigjor = () => {
    aktiv = false
    runde += 1
    for (const f of rydd) f()
    rydd = []
    apner = false
    synker = false
    synkIgjen = false
    lestSkrives = false
    if (utlopstid) clearTimeout(utlopstid)
    if (lesetid) clearTimeout(lesetid)
    utlopstid = null
    lesetid = null
  }

  /* --- Sending -------------------------------------------------------------- */

  const oppdaterVentende = (samtale: string, klientId: string, endring: Partial<Nanoventende> | null) =>
    iSamtale(samtale, (s) => ({
      ...s,
      ventende: endring ? s.ventende.map((v) => (v.klient_id === klientId ? { ...v, ...endring } : v)) : s.ventende.filter((v) => v.klient_id !== klientId),
    }))

  const ventendeI = (samtale: string, klientId: string) => {
    const plass = plassFor(samtale)
    return (plass && t[plass]?.ventende.find((v) => v.klient_id === klientId)) || null
  }

  const sendNa = async (samtale: string, klientId: string) => {
    const v = ventendeI(samtale, klientId)
    if (!aktiv || !v || t.status !== 'klar') return
    const min = runde
    try {
      const melding = await avh.send(samtale, { klientId, tekst: v.tekst, format: v.format, svarTil: v.svar_til?.id ?? null })
      if (!aktiv || runde !== min) return
      iSamtale(samtale, (s) => medMelding(s, melding))
      oppdaterVentende(samtale, klientId, null)
    } catch (feil) {
      if (!aktiv || runde !== min) return
      // Kan tilgangen være borte, sier hentingen det; teksten står til brukeren forkaster den.
      if (feil instanceof IngenTilgang) void synk()
      if (ventendeI(samtale, klientId)) oppdaterVentende(samtale, klientId, { status: 'feilet', feil: feiltekst(feil) })
    }
  }

  /** Stiller sendingen i køen. Det som står i køen når panelet lukkes, sendes ikke av den køen. */
  const iKo = (samtale: string, klientId: string) => {
    const min = runde
    sendekjede = sendekjede.then(() => (runde === min ? sendNa(samtale, klientId) : undefined))
  }

  /**
   * Sender på nytt det som ikke var bekreftet da panelet ble lukket, i den
   * rekkefølgen det ble skrevet. Svaret på den første sendingen ble ikke
   * lest, så ingen vet om den kom fram; databasen gir den samme meldingen for
   * samme `klient_id`, og en sending som ikke går, kan prøves igjen eller
   * forkastes.
   */
  const gjenopptaSendinger = () => {
    PLASSER.flatMap((p) => {
      const s = t[p]
      return s ? s.ventende.filter((v) => v.status === 'sender').map((v) => ({ samtale: s.id, v })) : []
    })
      .sort((a, b) => a.v.sendt_kl.localeCompare(b.v.sendt_kl))
      .forEach(({ samtale, v }) => iKo(samtale, v.klient_id))
  }

  const send = (samtale: string, utkast: Nanoutkast) => {
    if (!aktiv || t.status !== 'klar' || utkast.tekst.trim() === '' || !plassFor(samtale)) return
    const klient_id = avh.nyKlientId()
    const ny: Nanoventende = {
      klient_id,
      tekst: utkast.tekst,
      format: utkast.format,
      svar_til: utkast.svarTil,
      sendt_kl: new Date(na()).toISOString(),
      status: 'sender',
      feil: null,
    }
    iSamtale(samtale, (s) => ({ ...s, ventende: [...s.ventende, ny] }))
    iKo(samtale, klient_id)
  }

  const provIgjen = (samtale: string, klientId: string) => {
    if (!aktiv || ventendeI(samtale, klientId)?.status !== 'feilet') return
    oppdaterVentende(samtale, klientId, { status: 'sender', feil: null })
    iKo(samtale, klientId)
  }

  const forkast = (samtale: string, klientId: string) => {
    if (ventendeI(samtale, klientId)?.status === 'feilet') oppdaterVentende(samtale, klientId, null)
  }

  /* --- Endring, sletting og reaksjoner -------------------------------------- */

  /** Kjører kallet for meldingen; kaster med feilen på norsk når det ikke går. */
  const medMeldingen = async <T>(melding: string, kall: () => Promise<T>, etter: (samtale: string, svar: T) => void) => {
    const plass = plassMed(melding)
    const samtale = plass && t[plass]?.id
    if (!aktiv || t.status !== 'klar' || !samtale) throw new Error('Meldingen finnes ikke lenger.')
    const min = runde
    try {
      const svar = await kall()
      if (aktiv && runde === min) etter(samtale, svar)
    } catch (feil) {
      // Meldingen kan være slettet eller utløpt, eller tilgangen endret: hentingen viser hva som gjelder.
      if (aktiv && runde === min && feil instanceof IngenTilgang) void synk()
      throw somFeil(feil)
    }
  }

  const endre = (melding: string, tekst: string, format: Formatspenn[]) =>
    medMeldingen(
      melding,
      () => avh.endre(melding, tekst, format),
      (samtale, svar) => iSamtale(samtale, (s) => medMelding(s, svar)),
    )

  const slett = (melding: string) =>
    medMeldingen(
      melding,
      () => avh.slett(melding),
      (samtale) => iSamtale(samtale, (s) => utenMelding(s, melding)),
    )

  const reager = (melding: string, emoji: string) =>
    medMeldingen(
      melding,
      () => avh.reager(melding, emoji),
      (samtale, svar) => iSamtale(samtale, (s) => medMelding(s, svar)),
    )

  /* --- Lesingen ------------------------------------------------------------- */

  const skrivLest = async () => {
    lesetid = null
    if (lestSkrives || !aktiv) return
    lestSkrives = true
    const min = runde
    try {
      while (aktiv && runde === min && lesteko.size > 0) {
        const [samtale, numre] = lesteko.entries().next().value as [string, Set<number>]
        lesteko.delete(samtale)
        try {
          const svar = await avh.merkLest(samtale, [...numre])
          if (aktiv && runde === min) iSamtale(samtale, (s) => medUleste(s, svar))
        } catch (feil) {
          if (!aktiv || runde !== min) return
          if (feil instanceof IngenTilgang) {
            void synk()
            continue
          }
          // Tilbake i køen; neste merking eller henting prøver igjen.
          lesteko.set(samtale, new Set([...numre, ...(lesteko.get(samtale) ?? [])]))
          return
        }
      }
    } finally {
      if (runde === min) lestSkrives = false
    }
  }

  const merkLest = (samtale: string, nr: readonly number[]) => {
    const plass = plassFor(samtale)
    const s = plass && t[plass]
    if (!aktiv || t.status !== 'klar' || !s) return
    const nye = nr.filter((n) => s.uleste.has(n))
    if (nye.length === 0) return
    iSamtale(samtale, (x) => utenUleste(x, nye))
    lesteko.set(samtale, new Set([...(lesteko.get(samtale) ?? []), ...nye]))
    lesetid ??= setTimeout(() => void skrivLest(), LESEPAUSE_MS)
  }

  const merkAlleLest = async (samtale: string) => {
    if (!aktiv || t.status !== 'klar' || !plassFor(samtale)) return
    iSamtale(samtale, altLest)
    lesteko.delete(samtale)
    const min = runde
    try {
      const svar = await avh.merkLest(samtale, null)
      if (aktiv && runde === min) iSamtale(samtale, (s) => medUleste(s, svar))
    } catch (feil) {
      if (aktiv && runde === min) void synk()
      throw somFeil(feil)
    }
  }

  /* --- Eldre ---------------------------------------------------------------- */

  const hentEldre = async (samtale: string) => {
    const samtalen = () => {
      const plass = plassFor(samtale)
      return (plass && t[plass]) || null
    }
    const s = samtalen()
    if (!aktiv || t.status !== 'klar' || !s || !s.flereEldre || s.henterEldre || eldsteNr(s) === null) return
    iSamtale(samtale, (x) => ({ ...x, henterEldre: true }))
    const min = runde
    try {
      // Endrer samtalen seg mens siden hentes, kan siden mangle en sletting samtalen har fått: den hentes på nytt.
      for (let forsok = 0; forsok < FLEST_SIDEFORSOK; forsok++) {
        const na = samtalen()
        const forNr = na && na.flereEldre ? eldsteNr(na) : null
        if (!na || forNr === null) break
        const side = await avh.les(samtale, forNr, SIDESTORRELSE)
        if (!aktiv || runde !== min) return
        const tatt = samtalen()
        if (!tatt || !tarEldre(tatt, side, forNr)) continue
        iSamtale(samtale, (x) => medEldre(x, side, forNr))
        fjernUtgatte()
        return
      }
      iSamtale(samtale, (x) => (x.henterEldre ? { ...x, henterEldre: false } : x))
    } catch (feil) {
      if (!aktiv || runde !== min) return
      iSamtale(samtale, (x) => ({ ...x, henterEldre: false }))
      if (feil instanceof IngenTilgang) void synk()
      else sett({ nettfeil: true })
    }
  }

  const hentTil = async (samtale: string, nr: number) => {
    for (let i = 0; i < FLEST_SIDER; i++) {
      const plass = plassFor(samtale)
      const s = plass && t[plass]
      const eldste = s ? eldsteNr(s) : null
      if (!s || eldste === null || eldste <= nr || !s.flereEldre) return
      await hentEldre(samtale)
    }
  }

  /* --- Utsnittet ------------------------------------------------------------ */

  const handlinger = {
    na,
    hentEldre,
    hentTil,
    send,
    provIgjen,
    forkast,
    endre,
    slett,
    reager,
    merkLest,
    merkAlleLest,
    provPaNytt: () => void (t.status === 'feil' ? apne() : synk()),
  }

  const tilkobling = (): Tilkobling => {
    if (t.status === 'ingen_tilgang') return 'frakoblet'
    if (t.nettfeil || !erPaNett()) return 'frakoblet'
    return t.kanal
  }

  const hent = (): Nanomeldinger => {
    utsnitt ??= {
      status: t.status,
      feil: t.feil,
      tilkobling: tilkobling(),
      fagmiljo: t.fagmiljo,
      lokal: t.lokal,
      nasjonal: t.nasjonal,
      grenser: t.grenser,
      ...handlinger,
    }
    return utsnitt
  }

  const start = () => {
    if (aktiv) return
    aktiv = true
    runde += 1
    sendekjede = Promise.resolve()
    // Det som sto fra forrige gang panelet var åpent, vises med en gang og hentes opp.
    const harFraFor = t.status === 'klar'
    t = harFraFor ? { ...t, kanal: 'kobler_til', nettfeil: false } : START
    utsnitt = null

    rydd.push(avh.abonner(null, { vedRinging: iRunden(vedRinging), vedStatus: iRunden(vedKanal) }))

    const naarSynlig = iRunden(() => {
      if (erSynlig()) void synk()
    })
    const paNett = iRunden(() => {
      sett({})
      void synk()
    })
    const avNett = iRunden(() => sett({}))
    const livstegn = setInterval(naarSynlig, LIVSTEGN_MS)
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

    sett({})
    if (harFraFor) {
      fjernUtgatte()
      void synk()
      gjenopptaSendinger()
    } else void apne()
  }

  const stopp = () => {
    if (!aktiv) return
    // Det som er sett og ikke skrevet, skrives før abonnementet tas ned.
    for (const [samtale, numre] of lesteko) void avh.merkLest(samtale, [...numre]).catch(() => undefined)
    lesteko.clear()
    frigjor()
    // Ventende meldinger står: de som feilet, kan prøves igjen, og de som ikke er bekreftet, sendes på nytt ved neste start.
    for (const p of PLASSER) {
      const s = t[p]
      if (s?.henterEldre) t = { ...t, [p]: { ...s, henterEldre: false } }
    }
    utsnitt = null
  }

  const tom = () => {
    stopp()
    t = START
    utsnitt = null
    lesteko.clear()
    for (const lytter of [...lyttere]) lytter()
  }

  return {
    hent,
    lytt: (lytter) => {
      lyttere.add(lytter)
      return () => lyttere.delete(lytter)
    },
    start,
    stopp,
    tom,
  }
}
