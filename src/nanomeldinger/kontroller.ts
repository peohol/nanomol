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
 * Runden, oppkoblingen og sendekøen er de samme som i chatten
 * (`src/meldinger/livssyklus.ts` og `sendeko.ts`).
 *
 * Meldingsteksten skrives aldri i logger.
 */
import type { Abonner, Kanalstatus } from '../gruppechat/dorklokke'
import { IngenTilgang } from '../gruppechat/kall'
import type { Chatstatus, Tilkobling } from '../gruppechat/modell'
import { feiltekst, lagLivssyklus, tilkoblingen } from '../meldinger/livssyklus'
import { lagSendeko } from '../meldinger/sendeko'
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

const somFeil = (feil: unknown): Error => (feil instanceof Error ? feil : new Error(feiltekst(feil)))
/** Den lengste ventetiden en tidtaker tar. */
const LENGSTE_VENT = 2 ** 31 - 1

export function lagNanokontroller(avh: Nanoavhengigheter): Nanokontroller {
  let t: Indre = START
  let utsnitt: Nanomeldinger | null = null
  const lyttere = new Set<() => void>()

  /** Runden: svar fra før siste start eller stopp overses. */
  const liv = lagLivssyklus()
  const { iRunden } = liv

  let apner = false
  let synker = false
  let synkIgjen = false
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
    if (!liv.aktiv()) return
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
    if (!liv.aktiv() || apner) return
    apner = true
    const gjelder = liv.vakt()
    try {
      const svar = await avh.apne(SIDESTORRELSE)
      if (!gjelder()) return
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
      if (!gjelder()) return
      if (feil instanceof IngenTilgang) return stengUte(feil)
      sett(t.status === 'klar' ? { nettfeil: true } : { status: 'feil', feil: feiltekst(feil), nettfeil: true })
      return
    } finally {
      if (gjelder()) apner = false
    }
    // Det som skjedde mens åpningen ble lest og abonnementet ble satt opp.
    if (t.kanal === 'tilkoblet') void synk()
  }

  const fornySamtale = async (samtale: string, gjelder: () => boolean) => {
    const side = await avh.les(samtale, null, SIDESTORRELSE)
    if (gjelder()) iSamtale(samtale, (s) => fraSide(side, s))
  }

  /** Henter det som er nytt i begge samtalene, til det ikke er mer. */
  const synk = async (): Promise<void> => {
    if (!liv.aktiv() || t.status === 'ingen_tilgang') return
    if (t.status !== 'klar') {
      if (t.status === 'feil') return apne()
      return
    }
    if (synker) {
      synkIgjen = true
      return
    }
    synker = true
    const gjelder = liv.vakt()
    try {
      do {
        synkIgjen = false
        const tilstand = PLASSER.flatMap((p) => {
          const s = t[p]
          return s ? [{ samtale: s.id, etter: s.sisteEndring, fra_nr: s.flereEldre ? eldsteNr(s) : null }] : []
        })
        const svar = await avh.endringer(tilstand)
        if (!gjelder()) return
        stillKlokka(svar.tid)
        let apnePaNytt = false
        for (const e of svar.samtaler) {
          const fraNr = tilstand.find((x) => x.samtale === e.samtale)?.fra_nr ?? null
          if (!e.tilgang) apnePaNytt = true
          else if (e.forny) await fornySamtale(e.samtale, gjelder)
          else
            iSamtale(e.samtale, (s) => {
              // Eldre meldinger er lagt foran mens svaret var underveis: det hentes en gang til, med alt.
              if (!dekker(s, fraNr)) synkIgjen = true
              return medEndringer(s, e, fraNr)
            })
          if (!gjelder()) return
        }
        fjernUtgatte()
        if (t.nettfeil) sett({ nettfeil: false })
        // Tilgangen er endret (medlemskapet, eller fagmiljøet det arbeides i): alt leses på nytt.
        if (apnePaNytt) {
          sett({ lokal: null })
          await apne()
        }
      } while (synkIgjen && gjelder())
    } catch (feil) {
      if (!gjelder()) return
      if (feil instanceof IngenTilgang) stengUte(feil)
      else sett({ nettfeil: true })
    } finally {
      if (gjelder()) synker = false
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
    liv.stopp()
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

  const samtalen = (samtale: string): Nanosamtale | null => {
    const plass = plassFor(samtale)
    return (plass && t[plass]) || null
  }

  const ko = lagSendeko<Nanoventende, Nanomelding>({
    vakt: liv.vakt,
    klar: () => liv.aktiv() && t.status === 'klar',
    ventende: (samtale) => samtalen(samtale)?.ventende ?? [],
    settVentende: (samtale, ventende) => iSamtale(samtale, (s) => ({ ...s, ventende })),
    send: (samtale, v) => avh.send(samtale, { klientId: v.klient_id, tekst: v.tekst, format: v.format, svarTil: v.svar_til?.id ?? null }),
    vedSvar: (samtale, melding) => iSamtale(samtale, (s) => medMelding(s, melding)),
    vedFeil: (feil) => {
      // Kan tilgangen være borte, sier hentingen det; teksten står til brukeren forkaster den.
      if (feil instanceof IngenTilgang) void synk()
      return false
    },
  })

  const send = (samtale: string, utkast: Nanoutkast) => {
    if (!liv.aktiv() || t.status !== 'klar' || utkast.tekst.trim() === '' || !plassFor(samtale)) return
    ko.leggTil(samtale, {
      klient_id: avh.nyKlientId(),
      tekst: utkast.tekst,
      format: utkast.format,
      svar_til: utkast.svarTil,
      sendt_kl: new Date(na()).toISOString(),
      status: 'sender',
      feil: null,
    })
  }

  /* --- Endring, sletting og reaksjoner -------------------------------------- */

  /** Kjører kallet for meldingen; kaster med feilen på norsk når det ikke går. */
  const medMeldingen = async <T>(melding: string, kall: () => Promise<T>, etter: (samtale: string, svar: T) => void) => {
    const plass = plassMed(melding)
    const samtale = plass && t[plass]?.id
    if (!liv.aktiv() || t.status !== 'klar' || !samtale) throw new Error('Meldingen finnes ikke lenger.')
    const gjelder = liv.vakt()
    try {
      const svar = await kall()
      if (gjelder()) etter(samtale, svar)
    } catch (feil) {
      // Meldingen kan være slettet eller utløpt, eller tilgangen endret: hentingen viser hva som gjelder.
      if (gjelder() && feil instanceof IngenTilgang) void synk()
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
    if (lestSkrives || !liv.aktiv()) return
    lestSkrives = true
    const gjelder = liv.vakt()
    try {
      while (gjelder() && lesteko.size > 0) {
        const [samtale, numre] = lesteko.entries().next().value as [string, Set<number>]
        lesteko.delete(samtale)
        try {
          const svar = await avh.merkLest(samtale, [...numre])
          if (gjelder()) iSamtale(samtale, (s) => medUleste(s, svar))
        } catch (feil) {
          if (!gjelder()) return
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
      if (gjelder()) lestSkrives = false
    }
  }

  const merkLest = (samtale: string, nr: readonly number[]) => {
    const s = samtalen(samtale)
    if (!liv.aktiv() || t.status !== 'klar' || !s) return
    const nye = nr.filter((n) => s.uleste.has(n))
    if (nye.length === 0) return
    iSamtale(samtale, (x) => utenUleste(x, nye))
    lesteko.set(samtale, new Set([...(lesteko.get(samtale) ?? []), ...nye]))
    lesetid ??= setTimeout(() => void skrivLest(), LESEPAUSE_MS)
  }

  const merkAlleLest = async (samtale: string) => {
    if (!liv.aktiv() || t.status !== 'klar' || !plassFor(samtale)) return
    iSamtale(samtale, altLest)
    lesteko.delete(samtale)
    const gjelder = liv.vakt()
    try {
      const svar = await avh.merkLest(samtale, null)
      if (gjelder()) iSamtale(samtale, (s) => medUleste(s, svar))
    } catch (feil) {
      if (gjelder()) void synk()
      throw somFeil(feil)
    }
  }

  /* --- Eldre ---------------------------------------------------------------- */

  const hentEldre = async (samtale: string) => {
    const s = samtalen(samtale)
    if (!liv.aktiv() || t.status !== 'klar' || !s || !s.flereEldre || s.henterEldre || eldsteNr(s) === null) return
    iSamtale(samtale, (x) => ({ ...x, henterEldre: true }))
    const gjelder = liv.vakt()
    try {
      // Endrer samtalen seg mens siden hentes, kan siden mangle en sletting samtalen har fått: den hentes på nytt.
      for (let forsok = 0; forsok < FLEST_SIDEFORSOK; forsok++) {
        const na = samtalen(samtale)
        const forNr = na && na.flereEldre ? eldsteNr(na) : null
        if (!na || forNr === null) break
        const side = await avh.les(samtale, forNr, SIDESTORRELSE)
        if (!gjelder()) return
        const tatt = samtalen(samtale)
        if (!tatt || !tarEldre(tatt, side, forNr)) continue
        iSamtale(samtale, (x) => medEldre(x, side, forNr))
        fjernUtgatte()
        return
      }
      iSamtale(samtale, (x) => (x.henterEldre ? { ...x, henterEldre: false } : x))
    } catch (feil) {
      if (!gjelder()) return
      iSamtale(samtale, (x) => ({ ...x, henterEldre: false }))
      if (feil instanceof IngenTilgang) void synk()
      else sett({ nettfeil: true })
    }
  }

  const hentTil = async (samtale: string, nr: number) => {
    for (let i = 0; i < FLEST_SIDER; i++) {
      const s = samtalen(samtale)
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
    provIgjen: ko.provIgjen,
    forkast: ko.forkast,
    endre,
    slett,
    reager,
    merkLest,
    merkAlleLest,
    provPaNytt: () => void (t.status === 'feil' ? apne() : synk()),
  }

  const hent = (): Nanomeldinger => {
    utsnitt ??= {
      status: t.status,
      feil: t.feil,
      tilkobling: tilkoblingen(t),
      fagmiljo: t.fagmiljo,
      lokal: t.lokal,
      nasjonal: t.nasjonal,
      grenser: t.grenser,
      ...handlinger,
    }
    return utsnitt
  }

  const start = () => {
    if (liv.aktiv()) return
    // Det som sto fra forrige gang panelet var åpent, vises med en gang og hentes opp.
    const harFraFor = t.status === 'klar'
    t = harFraFor ? { ...t, kanal: 'kobler_til', nettfeil: false } : START
    utsnitt = null
    ko.nullstill()
    liv.start({
      abonner: (valg) => avh.abonner(null, valg),
      vedRinging,
      vedStatus: vedKanal,
      livstegnMs: LIVSTEGN_MS,
      vedSynlig: () => void synk(),
      vedPaNett: () => {
        sett({})
        void synk()
      },
      vedAvNett: () => sett({}),
    })

    sett({})
    if (harFraFor) {
      fjernUtgatte()
      void synk()
      // Det som ikke var bekreftet sendt da panelet ble lukket.
      ko.gjenoppta(PLASSER.flatMap((p) => t[p]?.id ?? []), na())
    } else void apne()
  }

  const stopp = () => {
    if (!liv.aktiv()) return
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
