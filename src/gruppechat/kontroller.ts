/**
 * Én åpen chat: henting, dørklokken, gjenoppkobling, livstegn, sending og
 * lest-merking (docs/gruppechat.md, «Sanntiden»). Kontrolleren er uten React,
 * så den kan prøves med falske kall og en falsk kanal; `useGruppechat` er det
 * tynne laget visningen bruker.
 *
 * Reglene:
 * - Den første siden er de nyeste meldingene. Eldre hentes på forespørsel.
 * - Dørklokken, ny tilkobling, synlig fane, nettet tilbake og livstegnet hvert
 *   45. sekund fører alle til samme henting: endringene siden
 *   endringstelleren, én henting om gangen, og til det ikke er mer å hente.
 * - Svarer databasen at den innloggede ikke har tilgang (`IngenTilgang`), er
 *   chatten stengt: meldingene tømmes, og abonnementet og livstegnet stopper.
 * - Reaksjonene går som en endring: svaret er meldingen slik den er etterpå.
 * - Egne meldinger sendes én om gangen, i den rekkefølgen de ble skrevet,
 *   med en `klient_id` som gjør at et nytt forsøk aldri gir en melding til.
 *   En sending som ikke var bekreftet da chatten ble lukket, står til den
 *   åpnes igjen, og sendes da på nytt med samme `klient_id`.
 * - En side med eldre meldinger som er lest før noe chatten alt har fått med
 *   seg, hentes på nytt i stedet for å flettes inn.
 *
 * Runden, oppkoblingen og sendekøen er de samme som i nanomeldingene
 * (`src/meldinger/livssyklus.ts` og `sendeko.ts`).
 *
 * Meldingsteksten skrives aldri i logger.
 */
import { feiltekst, lagLivssyklus, tilkoblingen } from '../meldinger/livssyklus'
import { lagSendeko } from '../meldinger/sendeko'
import { IngenTilgang, Sperret } from './kall'
import type { Chatendringer, Chatlesere, Chatside, Chatstatus, Direktemeta, Gruppechat, Gruppemelding, Meldingssvar, Tilkobling, Ventende } from './modell'
import { GRUPPECHAT_GRENSER } from './modell'
import type { Abonner, Kanalstatus } from '../sanntid/dorklokke'
import { eldsteNr, medEldre, medEndringer, medForsteSide, medMelding, tarEldre, TOM_MELDINGSTILSTAND, type Meldingstilstand } from './tilstand'

/**
 * Hvor ofte chatten henter endringene uten hendelser, mens den står åpen og
 * synlig. Kontrakten krever at en åpen chat tømmes innen ett minutt etter at
 * tilgangen er tatt (docs/gruppechat.md); 45 s gir rom for et tregt svar også
 * når tilgangen tas rett etter et livstegn.
 */
export const LIVSTEGN_MS = 45_000
/** Meldinger per side. */
export const SIDESTORRELSE = 50
/** Flest forsøk på en side med eldre meldinger når chatten endrer seg mens den hentes. */
const FLEST_SIDEFORSOK = 3

export interface Chatavhengigheter {
  lesGruppechat: (gruppe: string, forNr: number | null, antall: number) => Promise<Chatside>
  hentChatendringer: (gruppe: string, etter: number) => Promise<Chatendringer>
  sendGruppemelding: (gruppe: string, klientId: string, tekst: string, svarTil: string | null) => Promise<Gruppemelding>
  endreGruppemelding: (melding: string, tekst: string) => Promise<Gruppemelding>
  slettGruppemelding: (melding: string) => Promise<Gruppemelding>
  reagerGruppemelding: (melding: string, emoji: string) => Promise<Gruppemelding>
  merkGruppechatLest: (gruppe: string, tilNr: number) => Promise<void>
  abonner: Abonner
  nyKlientId: () => string
  /**
   * Tallet på uleste i gruppen kan ha endret seg (meldinger merket lest, eller
   * tilgangen er borte); samtalelista og gruppesiden henter det på nytt.
   */
  ulesteEndret: (gruppe: string) => void
}

export interface Chatkontroller {
  /** Det visningen ser nå. Samme objekt så lenge ingenting er endret. */
  hent: () => Gruppechat
  /** Kaller `lytter` ved hver endring; gir tilbake funksjonen som slutter å lytte. */
  lytt: (lytter: () => void) => () => void
  start: () => void
  /**
   * Tar ned abonnementet og livstegnet og glemmer meldingene. Det som er
   * sendt og ikke bekreftet, står til neste start.
   */
  stopp: () => void
  /** Stopper og glemmer alt, også det som ikke er bekreftet sendt. */
  tom: () => void
}

interface Indre extends Meldingstilstand {
  status: Chatstatus
  feil: string | null
  kanal: Tilkobling
  /** Siste henting feilet; tilkoblingen vises som brutt til en henting lykkes. */
  nettfeil: boolean
  henterEldre: boolean
  lestTilNr: number
  kanSkrive: boolean
  kanModerere: boolean
  lesere: Chatlesere
  grenser: Gruppechat['grenser']
  direkte: Direktemeta | null
}

const STARTTILSTAND: Indre = {
  ...TOM_MELDINGSTILSTAND,
  status: 'laster',
  feil: null,
  kanal: 'kobler_til',
  nettfeil: false,
  henterEldre: false,
  lestTilNr: 0,
  kanSkrive: false,
  kanModerere: false,
  lesere: { medlemmer: 0, systemarkitekter: true },
  grenser: { ...GRUPPECHAT_GRENSER },
  direkte: null,
}

export function lagChatkontroller(gruppe: string, avh: Chatavhengigheter): Chatkontroller {
  let t: Indre = STARTTILSTAND
  let utsnitt: Gruppechat | null = null
  const lyttere = new Set<() => void>()

  /** Runden: svar fra før siste start eller stopp overses. */
  const liv = lagLivssyklus()

  let synker = false
  let synkIgjen = false
  let lestSkrives = false
  let lestSkrevet = 0

  const sett = (endring: Partial<Indre>) => {
    t = { ...t, ...endring }
    utsnitt = null
    for (const lytter of [...lyttere]) lytter()
  }
  const settMeldinger = (ny: Meldingstilstand) => {
    if (ny.meldinger !== t.meldinger || ny.ventende !== t.ventende || ny.sisteEndring !== t.sisteEndring || ny.flereEldre !== t.flereEldre) sett(ny)
  }
  const stengUte = (feil: unknown) => {
    const forste = t.status !== 'ingen_tilgang'
    sett({ ...TOM_MELDINGSTILSTAND, status: 'ingen_tilgang', feil: feiltekst(feil), henterEldre: false, kanSkrive: false, kanModerere: false })
    frigjor()
    if (forste) avh.ulesteEndret(gruppe)
  }
  /** `true` når feilen stengte chatten. */
  const hvisUtestengt = (feil: unknown): boolean => {
    if (!(feil instanceof IngenTilgang)) return false
    stengUte(feil)
    return true
  }

  const brukMeta = (side: Chatside) =>
    sett({
      kanSkrive: side.kan_skrive,
      kanModerere: side.kan_moderere,
      lesere: side.lesere,
      grenser: side.grenser,
      direkte: side.direkte,
      lestTilNr: Math.max(t.lestTilNr, side.lest_til_nr),
    })

  /** Rettighetene som følger med endringene (bare i en direktesamtale). */
  const brukEndringsmeta = (e: Chatendringer) => {
    const endring: Partial<Indre> = {}
    if (e.kan_skrive !== undefined && e.kan_skrive !== t.kanSkrive) endring.kanSkrive = e.kan_skrive
    if (e.direkte !== undefined && JSON.stringify(e.direkte) !== JSON.stringify(t.direkte)) endring.direkte = e.direkte
    if (Object.keys(endring).length) sett(endring)
  }

  const lastForste = async () => {
    const ok = liv.iRunden((side: Chatside) => {
      settMeldinger(medForsteSide(t, side))
      brukMeta(side)
      sett({ status: 'klar', feil: null, nettfeil: false })
      // Det som ikke var bekreftet da chatten ble lukket, og som siden ikke bekreftet nå.
      ko.gjenoppta([gruppe])
    })
    const gjelder = liv.vakt()
    try {
      ok(await avh.lesGruppechat(gruppe, null, SIDESTORRELSE))
    } catch (feil) {
      if (!gjelder() || hvisUtestengt(feil)) return
      sett(t.status === 'klar' ? { nettfeil: true } : { status: 'feil', feil: feiltekst(feil), nettfeil: true })
      return
    }
    // Det som skjedde mens siden ble lest og abonnementet ble satt opp.
    if (t.kanal === 'tilkoblet') void synk()
  }

  /** Henter det som har skjedd siden endringstelleren, til det ikke er mer. */
  const synk = async (): Promise<void> => {
    if (!liv.aktiv() || t.status === 'ingen_tilgang') return
    if (t.status !== 'klar') {
      if (t.status === 'feil') return lastForste()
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
        const fra = t.sisteEndring
        const e = await avh.hentChatendringer(gruppe, fra)
        if (!gjelder()) return
        settMeldinger(medEndringer(t, e))
        brukEndringsmeta(e)
        if (t.nettfeil) sett({ nettfeil: false })
        // Mer å hente bare når telleren faktisk flyttet seg, så en feil i svaret ikke gir en evig løkke.
        if (e.flere && t.sisteEndring > fra) synkIgjen = true
      } while (synkIgjen)
    } catch (feil) {
      if (gjelder() && !hvisUtestengt(feil)) sett({ nettfeil: true })
    } finally {
      if (gjelder()) synker = false
    }
  }

  /** Henter også rettighetene og leserne på nytt, etter et brudd. */
  const oppfriskMeta = async () => {
    if (!liv.aktiv() || t.status !== 'klar') return
    const gjelder = liv.vakt()
    try {
      const side = await avh.lesGruppechat(gruppe, null, 1)
      if (gjelder()) brukMeta(side)
    } catch (feil) {
      if (gjelder()) hvisUtestengt(feil)
    }
  }

  const vedKanal = (status: Kanalstatus) => {
    const varBrutt = t.kanal === 'frakoblet'
    sett({ kanal: status })
    if (status !== 'tilkoblet') return
    void synk()
    if (varBrutt) void oppfriskMeta()
  }

  const vedRinging = (sisteEndring: number | null) => {
    if (sisteEndring !== null && sisteEndring <= t.sisteEndring) return
    void synk()
  }

  const frigjor = () => {
    liv.stopp()
    synker = false
    synkIgjen = false
    lestSkrives = false
  }

  /* --- Sending -------------------------------------------------------------- */

  const ko = lagSendeko<Ventende, Gruppemelding>({
    vakt: liv.vakt,
    klar: () => liv.aktiv() && t.status === 'klar',
    ventende: () => t.ventende,
    settVentende: (_gruppe, ventende) => sett({ ventende }),
    send: (_gruppe, v) => avh.sendGruppemelding(gruppe, v.klient_id, v.tekst, v.svar_til?.id ?? null),
    vedSvar: (_gruppe, melding) => settMeldinger(medMelding(t, melding)),
    vedFeil: (feil) => {
      if (hvisUtestengt(feil)) return true
      // Kan det ikke skrives lenger, vises det med en gang, ikke først ved neste livstegn.
      if (feil instanceof Sperret) void oppfriskMeta()
      return false
    },
  })

  const send = (tekst: string, svarTil: Meldingssvar | null = null) => {
    if (!liv.aktiv() || t.status !== 'klar' || tekst.trim() === '') return
    ko.leggTil(gruppe, { klient_id: avh.nyKlientId(), tekst, sendt_kl: new Date().toISOString(), svar_til: svarTil, status: 'sender', feil: null })
  }

  /** Endrer eller sletter; kaster med feilen på norsk når det ikke går. */
  const endreMed = async (kall: () => Promise<Gruppemelding>) => {
    if (!liv.aktiv() || t.status !== 'klar') throw new Error('Chatten er ikke klar.')
    const gjelder = liv.vakt()
    try {
      const melding = await kall()
      if (gjelder()) settMeldinger(medMelding(t, melding))
    } catch (feil) {
      if (gjelder() && !hvisUtestengt(feil) && feil instanceof Sperret) void oppfriskMeta()
      throw feil instanceof Error ? feil : new Error(feiltekst(feil))
    }
  }

  /* --- Lest ----------------------------------------------------------------- */

  const skrivLest = async () => {
    if (lestSkrives || !liv.aktiv()) return
    lestSkrives = true
    const gjelder = liv.vakt()
    try {
      while (gjelder() && t.lestTilNr > lestSkrevet) {
        const til = t.lestTilNr
        await avh.merkGruppechatLest(gruppe, til)
        lestSkrevet = Math.max(lestSkrevet, til)
        avh.ulesteEndret(gruppe)
      }
    } catch (feil) {
      // Neste merking prøver igjen; tallet her står.
      if (gjelder()) hvisUtestengt(feil)
    } finally {
      if (gjelder()) lestSkrives = false
    }
  }

  const merkLest = (nr: number) => {
    if (!liv.aktiv() || t.status !== 'klar' || !(nr > t.lestTilNr)) return
    sett({ lestTilNr: nr })
    void skrivLest()
  }

  /* --- Eldre ---------------------------------------------------------------- */

  const hentEldre = async () => {
    if (!liv.aktiv() || t.status !== 'klar' || !t.flereEldre || t.henterEldre || eldsteNr(t) === null) return
    sett({ henterEldre: true })
    const gjelder = liv.vakt()
    try {
      // Endrer chatten seg mens siden hentes, kan siden mangle en sletting chatten har fått: den hentes på nytt.
      for (let forsok = 0; forsok < FLEST_SIDEFORSOK; forsok++) {
        const forNr = t.flereEldre ? eldsteNr(t) : null
        if (forNr === null) break
        const side = await avh.lesGruppechat(gruppe, forNr, SIDESTORRELSE)
        if (!gjelder()) return
        if (!tarEldre(t, side, forNr)) continue
        settMeldinger(medEldre(t, side, forNr))
        break
      }
      sett({ henterEldre: false })
    } catch (feil) {
      if (!gjelder() || hvisUtestengt(feil)) return
      sett({ henterEldre: false, nettfeil: true })
    }
  }

  /* --- Utsnittet -------------------------------------------------------------- */

  const handlinger = {
    hentEldre,
    send,
    provIgjen: (klientId: string) => ko.provIgjen(gruppe, klientId),
    forkast: (klientId: string) => ko.forkast(gruppe, klientId),
    endre: (melding: string, tekst: string) => endreMed(() => avh.endreGruppemelding(melding, tekst)),
    slett: (melding: string) => endreMed(() => avh.slettGruppemelding(melding)),
    reager: (melding: string, emoji: string) => endreMed(() => avh.reagerGruppemelding(melding, emoji)),
    merkLest,
    oppfrisk: () => {
      void synk()
      void oppfriskMeta()
    },
  }

  const hent = (): Gruppechat => {
    utsnitt ??= {
      status: t.status,
      feil: t.feil,
      tilkobling: tilkoblingen(t),
      meldinger: t.meldinger,
      ventende: t.ventende,
      flereEldre: t.flereEldre,
      henterEldre: t.henterEldre,
      lestTilNr: t.lestTilNr,
      kanSkrive: t.kanSkrive,
      kanModerere: t.kanModerere,
      lesere: t.lesere,
      grenser: t.grenser,
      direkte: t.direkte,
      ...handlinger,
    }
    return utsnitt
  }

  const start = () => {
    if (liv.aktiv()) return
    // Det som ikke var bekreftet sendt da chatten sist ble lukket, står.
    t = { ...STARTTILSTAND, ventende: t.ventende }
    utsnitt = null
    lestSkrevet = 0
    ko.nullstill()
    liv.start({
      abonner: (valg) => avh.abonner(gruppe, valg),
      vedRinging,
      vedStatus: vedKanal,
      livstegnMs: LIVSTEGN_MS,
      vedSynlig: () => void synk(),
      vedPaNett: () => {
        sett({})
        void synk()
        void oppfriskMeta()
      },
      vedAvNett: () => sett({}),
    })

    sett({})
    void lastForste()
  }

  const stopp = () => {
    if (liv.aktiv()) frigjor()
    // Meldingene blir ikke liggende i minnet. Det ventende står: det som feilet, kan prøves igjen,
    // og det som ikke er bekreftet, sendes på nytt ved neste start.
    t = { ...STARTTILSTAND, ventende: t.ventende }
    utsnitt = null
  }

  const tom = () => {
    stopp()
    t = STARTTILSTAND
    utsnitt = null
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
