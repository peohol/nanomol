/**
 * En falsk nettleser for varslene på enheten (`src/chatvarsler/enhet.ts`):
 * push-tjenesten, tjenestearbeideren, tillatelsen, det lokale lageret, økten
 * og låsen er felles for alle faner, slik de er i en ekte nettleser, og hver
 * `fane()` er en egen instans av appen. Serveren følger
 * `lagre_pushabonnement` og `slett_pushabonnement`: bare med innloggingen til
 * kontoen det gjelder, og et endepunkt som står på en annen konto, lagres
 * ikke. Push-tjenesten leverer bare til abonnementer som står på enheten
 * (`levert`), også når raden står hos serveren. Tjenestearbeideren viser
 * innhold bare når kontoen som er logget inn, er eieren (`viserInnhold`, som
 * `public/chatvarsler.js`). Bare syntetiske kontoer.
 */
import { vi } from 'vitest'
import { AnnenKonto } from '../../auth/annenkonto'
import { EIERNOKKEL, EndepunktOpptatt, lagChatvarsler, type Chatvarsler, type Lagretabonnement, type Varselserver } from '../../chatvarsler/enhet'
import type { Visning } from '../../chatvarsler/visning'

export const NOKKEL = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
export const NYTT = 'https://fcm.googleapis.com/fcm/send/ny'

const nokkelbytes = (b64: string) => {
  const vanlig = b64.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(vanlig + '='.repeat((4 - (vanlig.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer
}

/**
 * Hvordan nettleseren svarer når et abonnement avsluttes (`unsubscribe`) eller
 * tjenestearbeideren avregistreres (`unregister`): `ok`, `usann` (svarer
 * `false`), `avvist` (kaster) eller `henger` (svarer aldri). Bare `ok` fjerner
 * noe.
 */
export type Nettlesersvar = 'ok' | 'usann' | 'avvist' | 'henger'

async function svarSom(svar: Nettlesersvar, ok: () => void): Promise<boolean> {
  if (svar === 'henger') return new Promise<boolean>(() => undefined)
  if (svar === 'avvist') throw new DOMException('Nettleseren avviste kallet.', 'InvalidStateError')
  if (svar === 'usann') return false
  ok()
  return true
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
  /** Kontoen i det lokale lageret som abonnementet hører til. */
  eier?: string | null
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
  /** Hver fane med sin egen lås, som før låsen var felles (bare for å vise hva låsen gjør). */
  laasPerFane?: boolean
  /** Hvordan nettleseren svarer på `unsubscribe`, `unregister` og avlesningen av abonnementet; kan byttes underveis (`atferd`). */
  avslutt?: Nettlesersvar
  avregistrer?: Nettlesersvar
  les?: Nettlesersvar
  /** Hvor lenge appen venter på nettleseren og på serveren (`frist` og `serverfrist` i `lagChatvarsler`). */
  frist?: number
  serverfrist?: number
}

export function falskNettleser({
  tillatelse = 'default',
  svar = 'granted',
  stotte = true,
  ua = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0',
  eier = null,
  abonnement = null,
  konto = 'bruker-1',
  vent = async () => undefined,
  endepunkter = [],
  rader = {},
  utenLaas = false,
  laasPerFane = false,
  avslutt = 'ok',
  avregistrer = 'ok',
  les = 'ok',
  frist,
  serverfrist,
}: Nettleseroppsett = {}) {
  const okt = { konto }
  const atferd = { avslutt, avregistrer, les }
  /** Det tjenestearbeideren leser (`visning.ts`); appen fører inn kontoen ved innlogging og utlogging (`byttKonto`). */
  const visning: Visning = { innlogget: konto, eier: null }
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
  const lager = new Map<string, string>(eier ? [[EIERNOKKEL, eier]] : [])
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
  const pushManager = {
    getSubscription: () => lest(() => [...abonnert][0] ?? null),
    subscribe: vi.fn(async () => {
      const e = endepunkter[neste] ?? (neste === 0 ? NYTT : `${NYTT}-${neste + 1}`)
      neste++
      return nytt(e)
    }),
  }
  const Notification = {
    permission: tillatelse,
    requestPermission: vi.fn(async () => (Notification.permission = svar)),
  }
  // Som i nettleseren: en avregistrert tjenestearbeider tar abonnementene med seg.
  const unregister = vi.fn(() =>
    svarSom(atferd.avregistrer, () => {
      abonnert.clear()
      registrert = false
    }),
  )
  const registreringen = { pushManager, unregister }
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

  function fane(): Chatvarsler {
    const nr = ++faner
    const lyttere = new Set<(nokkel: string | null) => void>()
    fanelyttere.set(nr, lyttere)
    const meldAndre = (nokkel: string) => {
      for (const [n, l] of fanelyttere) if (n !== nr) for (const f of l) f(nokkel)
    }
    return lagChatvarsler({
      navigator,
      vindu: {
        isSecureContext: true,
        matchMedia: () => ({ matches: false }) as MediaQueryList,
        ...(stotte && { PushManager: {}, Notification: Notification as unknown as typeof globalThis.Notification }),
      },
      lager: {
        getItem: (k) => lager.get(k) ?? null,
        setItem: (k, v) => {
          lager.set(k, v)
          meldAndre(k)
        },
        removeItem: (k) => {
          lager.delete(k)
          meldAndre(k)
        },
      },
      server,
      innlogget: async () => okt.konto,
      laas: utenLaas ? null : laasPerFane ? lagLaas() : felles,
      vedLagerendring: (f) => {
        lyttere.add(f)
        return () => void lyttere.delete(f)
      },
      grunnadresse: 'https://ousfar.example/',
      visning: {
        skriv: async (endring) => {
          Object.assign(visning, endring)
          return true
        },
      },
      frist,
      serverfrist,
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

  return {
    fane,
    holdTilbake,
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
    unregister,
    atferd,
    visning,
    /** Om tjenestearbeideren viser innholdet i et varsel nå. */
    viserInnhold: () => visning.innlogget !== null && visning.innlogget === visning.eier,
    /** Logger inn `ny` (eller ut, med `null`), slik økten melder det (`meldInnlogget`). */
    byttKonto: (ny: string | null) => {
      okt.konto = ny
      visning.innlogget = ny
    },
    /** Om push-tjenesten leverer et varsel til `endepunkt`: bare når abonnementet står på enheten. */
    levert: (endepunkt: string) => [...abonnert].some((a) => a.endpoint === endepunkt),
    Notification,
    pushManager,
    okt,
  }
}
