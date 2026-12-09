/**
 * En falsk nettleser for varslene på enheten (`src/chatvarsler/enhet.ts`):
 * push-tjenesten, tjenestearbeideren, tillatelsen, det lokale lageret, økten
 * og låsen er felles for alle faner, slik de er i en ekte nettleser, og hver
 * `fane()` er en egen instans av appen. Serveren følger
 * `lagre_pushabonnement` og `slett_pushabonnement`: bare med innloggingen til
 * kontoen det gjelder, og et endepunkt som står på en annen konto, lagres
 * ikke. Push-tjenesten leverer bare til abonnementer som står på enheten
 * (`levert`), også når raden står hos serveren. Varslene som vises, står i
 * `vist`. `gammelFane()` er en fane med versjonen fra main
 * (`framain/enhet.ts`), som ikke er lastet på nytt etter oppdateringen. Bare
 * syntetiske kontoer.
 */
import { vi } from 'vitest'
import { AnnenKonto } from '../../auth/annenkonto'
import { EIERNOKKEL, EndepunktOpptatt, TIDLIGERE_EIERNOKKEL, lagChatvarsler, type Chatvarsler, type Lagretabonnement, type Varselserver } from '../../chatvarsler/enhet'
import { lagChatvarsler as lagFraMain } from './framain/enhet'

export const NOKKEL = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
export const NYTT = 'https://fcm.googleapis.com/fcm/send/ny'

const nokkelbytes = (b64: string) => {
  const vanlig = b64.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(vanlig + '='.repeat((4 - (vanlig.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer
}

/**
 * Hvordan nettleseren svarer når et abonnement avsluttes (`unsubscribe`) eller
 * leses: `ok`, `usann` (svarer `false`), `avvist` (kaster) eller `henger`
 * (svarer aldri). Bare `ok` fjerner noe.
 */
export type Nettlesersvar = 'ok' | 'usann' | 'avvist' | 'henger'

async function svarSom(svar: Nettlesersvar, ok: () => void): Promise<boolean> {
  if (svar === 'henger') return new Promise<boolean>(() => undefined)
  if (svar === 'avvist') throw new DOMException('Nettleseren avviste kallet.', 'InvalidStateError')
  if (svar === 'usann') return false
  ok()
  return true
}

const likeBytes = (a: BufferSource | undefined, b: BufferSource | undefined) => {
  const tall = (x: BufferSource | undefined) => (x ? [...new Uint8Array(ArrayBuffer.isView(x) ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x)] : [])
  return tall(a).join() === tall(b).join()
}

/** En port som holder til den åpnes. */
export function port() {
  let apne: () => void = () => undefined
  const venter = new Promise<void>((r) => (apne = r))
  return { vent: () => venter, apne: () => apne() }
}

export interface Falskabonnement {
  endpoint: string
  options: { applicationServerKey: ArrayBuffer }
  getKey: (navn: string) => ArrayBuffer
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<boolean>>>
}

function lagAbonnement(abonnert: Set<Falskabonnement>, endepunkt: string, nokkel: string, svar: () => Nettlesersvar): Falskabonnement {
  const a: Falskabonnement = {
    endpoint: endepunkt,
    options: { applicationServerKey: nokkelbytes(nokkel) },
    getKey: (navn: string) => new Uint8Array(navn === 'auth' ? 16 : 65).fill(7).buffer,
    unsubscribe: vi.fn(() => svarSom(svar(), () => abonnert.delete(a))),
  }
  return a
}

export interface Nettleseroppsett {
  tillatelse?: NotificationPermission
  svar?: NotificationPermission
  stotte?: boolean
  ua?: string
  /** Kontoen i det lokale lageret som abonnementet fra før (`abonnement`) hører til. */
  eier?: string | null
  /** Bare eieren fra før oppdateringen (`TIDLIGERE_EIERNOKKEL`, bare kontoen), som en nettleser der varslene ble slått på før runde 8. */
  tidligereEier?: string | null
  /** Et abonnement på enheten fra før, med dette endepunktet. */
  abonnement?: string | null
  /** Kontoen som er logget inn i nettleseren; kan byttes underveis (`okt.konto`). */
  konto?: string | null
  /** Venter før registreringen hentes, som en treg nettleser. */
  vent?: () => Promise<void>
  /** Endepunktene push-tjenesten gir, i rekkefølge; deretter `NYTT`, `NYTT-2` osv. */
  endepunkter?: string[]
  /** Endepunktene som alt står på en konto hos serveren. */
  rader?: Record<string, string>
  /** Uten Web Locks i nettleseren. */
  utenLaas?: boolean
  /** Uten lokalt lager i de nye fanene (det kaster, eller er slått av). */
  utenLager?: boolean
  /** Hver fane med sin egen lås, som før låsen var felles (bare for å vise hva låsen gjør). */
  laasPerFane?: boolean
  /** Hvordan nettleseren svarer på `unsubscribe` og avlesningen av abonnementet; kan byttes underveis (`atferd`). */
  avslutt?: Nettlesersvar
  les?: Nettlesersvar
  /** Fristene i `lagChatvarsler`. */
  frist?: number
  serverfrist?: number
  operasjonsfrist?: number
}

export function falskNettleser({
  tillatelse = 'default',
  svar = 'granted',
  stotte = true,
  ua = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0',
  eier = null,
  tidligereEier = null,
  abonnement = null,
  konto = 'bruker-1',
  vent = async () => undefined,
  endepunkter = [],
  rader = {},
  utenLaas = false,
  utenLager = false,
  laasPerFane = false,
  avslutt = 'ok',
  les = 'ok',
  frist,
  serverfrist,
  operasjonsfrist,
}: Nettleseroppsett = {}) {
  /** `nr` teller innloggingene: en ny innlogging, også med den samme kontoen, er en annen. */
  const okt = { konto, nr: 0 }
  const standardInnlogget = async () => okt.konto
  const atferd = { avslutt, les }
  /** Som en avlesning i nettleseren: `ok` gir svaret, ellers avvises den eller henger. */
  const lest = async <T>(svar: () => T): Promise<T> => {
    if (atferd.les === 'henger') return new Promise<T>(() => undefined)
    if (atferd.les === 'avvist') throw new DOMException('Nettleseren avviste avlesningen.', 'InvalidStateError')
    return svar()
  }
  const abonnert = new Set<Falskabonnement>()
  const nytt = (endepunkt: string, nokkel = NOKKEL) => {
    const a = lagAbonnement(abonnert, endepunkt, nokkel, () => atferd.avslutt)
    abonnert.add(a)
    return a
  }
  const fra = abonnement === null ? null : nytt(abonnement)
  let registrert = fra !== null
  const lager = new Map<string, string>([
    ...(eier
      ? [
          [EIERNOKKEL, JSON.stringify({ konto: eier, endepunkt: abonnement ?? 'ukjent', kl: 0 })],
          [TIDLIGERE_EIERNOKKEL, eier],
        ]
      : []),
    ...(tidligereEier ? [[TIDLIGERE_EIERNOKKEL, tidligereEier]] : []),
  ] as [string, string][])
  /** Endepunktene hos serveren, med kontoen de står på. */
  const server_ = new Map<string, string>(Object.entries(rader))
  const lagret: Lagretabonnement[] = []
  const slettet: string[] = []
  const server: Varselserver = {
    nokkel: vi.fn(async () => NOKKEL),
    // Som `auth/kontobundet.ts` og `lagre_pushabonnement`.
    lagre: vi.fn(async (a: Lagretabonnement, bruker: string) => {
      if (okt.konto !== bruker) throw new AnnenKonto()
      const har = server_.get(a.endepunkt)
      if (har !== undefined && har !== bruker) throw new EndepunktOpptatt()
      server_.set(a.endepunkt, bruker)
      lagret.push(a)
    }),
    slett: vi.fn(async (endepunkt: string, bruker: string) => {
      if (okt.konto !== bruker) throw new AnnenKonto()
      if (server_.get(endepunkt) === bruker) server_.delete(endepunkt)
      slettet.push(endepunkt)
    }),
  }
  let neste = 0
  /** Avlesningen som holdes tilbake (`holdAvlesning`): svaret gjelder enheten når porten åpnes. */
  let holdt: { naar: () => boolean; p: ReturnType<typeof port>; tatt: boolean } | null = null
  const pushManager = {
    getSubscription: async () => {
      const h = holdt
      if (h && !h.tatt && h.naar()) {
        h.tatt = true
        await h.p.vent()
      }
      return lest(() => [...abonnert][0] ?? null)
    },
    // Som i nettleseren: ett abonnement per registrering. Med den samme nøkkelen gis det som står; med en annen avvises kallet.
    subscribe: vi.fn(async (valg?: { applicationServerKey?: BufferSource }) => {
      const har = [...abonnert][0]
      if (har) {
        if (likeBytes(har.options.applicationServerKey, valg?.applicationServerKey)) return har
        throw new DOMException('Et abonnement med en annen nøkkel står.', 'InvalidStateError')
      }
      const e = endepunkter[neste] ?? (neste === 0 ? NYTT : `${NYTT}-${neste + 1}`)
      neste++
      return nytt(e)
    }),
  }
  const Notification = {
    permission: tillatelse,
    requestPermission: vi.fn(async () => (Notification.permission = svar)),
  }
  /** Varslene som vises fra appen. */
  const vist: { tittel: string; valg?: NotificationOptions; close: () => void }[] = []
  const visVarsel = (tittel: string, valg?: NotificationOptions) => {
    const v = { tittel, valg, close: () => void vist.splice(vist.indexOf(v), 1) }
    vist.push(v)
  }
  const registreringen = {
    pushManager,
    getNotifications: async () => [...vist],
    showNotification: async (tittel: string, valg?: NotificationOptions) => visVarsel(tittel, valg),
  }
  const register = vi.fn(async () => {
    registrert = true
    return registreringen
  })
  const navigator = {
    userAgent: ua,
    platform: ua.includes('iPhone') ? 'iPhone' : 'Linux x86_64',
    maxTouchPoints: 0,
    ...(stotte && {
      serviceWorker: {
        register,
        ready: Promise.resolve(),
        getRegistration: async () => {
          await vent()
          return lest(() => (registrert ? registreringen : undefined))
        },
      },
    }),
  } as unknown as Navigator

  /** Som Web Locks: én om gangen, i den rekkefølgen de ber om det. */
  const lagLaas = () => {
    let ko: Promise<unknown> = Promise.resolve()
    return <T>(operasjon: () => Promise<T>): Promise<T> => {
      const n = ko.then(operasjon)
      ko = n.catch(() => undefined)
      return n
    }
  }
  const felles = lagLaas()
  /** `storage`-hendelsene: en endring i én fane meldes til de andre. */
  const fanelyttere = new Map<number, Set<(nokkel: string | null) => void>>()
  let faner = 0

  const vindu = {
    isSecureContext: true,
    matchMedia: () => ({ matches: false }) as MediaQueryList,
    ...(stotte && { PushManager: {}, Notification: Notification as unknown as typeof globalThis.Notification }),
  }
  /** Det lokale lageret slik fane `nr` ser det: en endring meldes til de andre fanene (`storage`). */
  const lageretI = (nr: number) => {
    const meldAndre = (nokkel: string) => {
      for (const [n, l] of fanelyttere) if (n !== nr) for (const f of l) f(nokkel)
    }
    return {
      getItem: (k: string) => lager.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lager.set(k, v)
        meldAndre(k)
      },
      removeItem: (k: string) => {
        lager.delete(k)
        meldAndre(k)
      },
    }
  }

  /** En fane; `innlogget` erstatter avlesningen av innloggingen i den (som en som ikke svarer). */
  function fane(innlogget: () => Promise<string | null> = standardInnlogget): Chatvarsler {
    const nr = ++faner
    const lyttere = new Set<(nokkel: string | null) => void>()
    fanelyttere.set(nr, lyttere)
    return lagChatvarsler({
      navigator,
      vindu,
      lager: utenLager ? null : lageretI(nr),
      server,
      innlogget,
      // Med en egen avlesning av innloggingen (som en som ikke svarer) gjelder den også for innloggingen.
      innlogging: innlogget === standardInnlogget ? async () => (okt.konto === null ? null : `${okt.konto}#${okt.nr}`) : undefined,
      laas: utenLaas ? null : laasPerFane ? lagLaas() : felles,
      vedLagerendring: (f) => {
        lyttere.add(f)
        return () => void lyttere.delete(f)
      },
      grunnadresse: 'https://ousfar.example/',
      frist,
      serverfrist,
      operasjonsfrist,
    })
  }

  /**
   * En fane med versjonen fra main, som ikke er lastet på nytt: den holder
   * ikke låsen, skriver bare den gamle nøkkelen, og kaller serveren med den
   * innloggingen som gjelder i nettleseren når kallet sendes (main bandt ikke
   * kallene til en konto).
   */
  function gammelFane() {
    const nr = ++faner
    fanelyttere.set(nr, new Set())
    const somInnlogget = (kall: (bruker: string) => Promise<void>) => (okt.konto === null ? Promise.reject(new Error('Ikke logget inn.')) : kall(okt.konto))
    return lagFraMain({
      navigator,
      vindu,
      lager: lageretI(nr),
      server: {
        nokkel: () => server.nokkel(),
        lagre: (a) => somInnlogget((b) => server.lagre(a, b)),
        slett: (e) => somInnlogget((b) => server.slett(e, b)),
      },
      grunnadresse: 'https://ousfar.example/',
    })
  }

  /**
   * Holder det neste kallet `navn` til serveren tilbake til porten åpnes.
   * Innloggingen sjekkes når kallet sendes (`auth/kontobundet.ts`), og
   * kallet bærer den med seg; databasen nås først når porten åpnes.
   */
  function holdTilbake(navn: 'lagre' | 'slett') {
    const p = port()
    const kall = vi.mocked(server[navn]) as ReturnType<typeof vi.fn<(x: never, bruker: string) => Promise<void>>>
    const ekte = kall.getMockImplementation()!
    kall.mockImplementationOnce(async (x, bruker) => {
      if (okt.konto !== bruker) throw new AnnenKonto()
      await p.vent()
      const naa = okt.konto
      okt.konto = bruker
      try {
        await ekte(x, bruker)
      } finally {
        okt.konto = naa
      }
    })
    return p.apne
  }

  /**
   * Holder den neste avlesningen av abonnementet der `naar()` er sant, til
   * porten åpnes; svaret er det som står på enheten da. `holdt()` er sant
   * når en avlesning venter.
   */
  function holdAvlesning(naar: () => boolean = () => true) {
    const h = { naar, p: port(), tatt: false }
    holdt = h
    return { slipp: h.p.apne, holdt: () => h.tatt }
  }

  return {
    fane,
    gammelFane,
    holdTilbake,
    holdAvlesning,
    /** Abonnementet på enheten fra før (`abonnement`). */
    fra,
    abonnert,
    /** Endepunktene hos serveren, med kontoen de står på. */
    hosServeren: server_,
    server,
    lagret,
    slettet,
    lager,
    register,
    registreringen,
    atferd,
    vist,
    visVarsel,
    /** Kontoen abonnementet står på i det lokale lageret, eller `null`. */
    eier: (): string | null => (JSON.parse(lager.get(EIERNOKKEL) ?? 'null') as { konto?: string } | null)?.konto ?? null,
    /** Endepunktet eieren i det lokale lageret gjelder. */
    eierAvEndepunkt: (): string | null => (JSON.parse(lager.get(EIERNOKKEL) ?? 'null') as { endepunkt?: string } | null)?.endepunkt ?? null,
    /** Logger inn `ny`, eller ut med `null`. */
    byttKonto: (ny: string | null) => {
      okt.nr++
      okt.konto = ny
    },
    /** Logger den samme kontoen inn på nytt: en ny innlogging. */
    loggInnIgjen: () => {
      okt.nr++
    },
    /** Om push-tjenesten leverer et varsel til `endepunkt`: bare når abonnementet står på enheten. */
    /** Eieren fra før oppdateringen (`TIDLIGERE_EIERNOKKEL`), slik en fane med den forrige versjonen leser den. */
    tidligereEier: (): string | null => lager.get(TIDLIGERE_EIERNOKKEL) ?? null,
    /** Som en fane med den forrige versjonen av appen som skriver i det lokale lageret (`null` fjerner): de andre fanene får beskjed. */
    gammelFaneSkriver: (nokkel: string, verdi: string | null) => {
      if (verdi === null) lager.delete(nokkel)
      else lager.set(nokkel, verdi)
      for (const l of fanelyttere.values()) for (const f of l) f(nokkel)
    },
    levert: (endepunkt: string) => [...abonnert].some((a) => a.endpoint === endepunkt),
    Notification,
    pushManager,
    okt,
  }
}
