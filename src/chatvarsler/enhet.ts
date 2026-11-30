/**
 * Varslene om nye chatmeldinger på denne enheten (docs/chatvarsler.md):
 * tjenestearbeideren, tillatelsen i nettleseren og abonnementet hos
 * push-tjenesten, og hvem på enheten det hører til.
 *
 * Valget er per enhet: å slå på her gir varsler bare i denne nettleseren.
 * Abonnementet avsluttes når brukeren slår av eller logger ut, og når en
 * annen konto logger inn i den samme nettleseren.
 *
 * Abonnementet, tjenestearbeideren og eieren i det lokale lageret er felles
 * for alle faner i nettleseren. Derfor går hver operasjon på enheten alene
 * blant alle fanene (Web Locks, `laas`), og hver av dem gjelder bare kontoen
 * som er logget inn når den kjører. Bryteren står på bare når abonnementet
 * hører til kontoen som ser den; det en annen konto har slått på, vises som av.
 * Ingen operasjon holder enheten mens den venter på serveren eller nettleseren
 * uten en frist, og ved avslag og utlogging avsluttes abonnementet på enheten
 * før noe venter på serveren. Hva varslene kan vise, avgjør tjenestearbeideren
 * uten nettet (`visning.ts`).
 *
 * Nettleseren nås bare gjennom `Enhetsavhengigheter`, så logikken kan prøves
 * uten en ekte nettleser.
 */
import { AnnenKonto } from '../auth/annenkonto'
import type { Visningslager } from './visning'

/** Hvordan det står til med varslene på enheten. */
export type Varseltilstand =
  /** Nettleseren kan ikke vise varsler fra appen. */
  | 'ustottet'
  /** iPhone og iPad: varsler krever at appen er lagt til på Hjem-skjermen og åpnet derfra. */
  | 'hjemskjerm'
  /** Brukeren har sagt nei til varsler for siden i nettleseren. */
  | 'blokkert'
  | 'av'
  | 'pa'

/** Det tjenestearbeideren sender når et varsel er trykket på (`public/chatvarsler.js`). */
export const APNE_MELDING = 'ousfar-chatvarsel-apne'

/** Fila med tjenestearbeideren, ved siden av `index.html`. */
export const TJENESTEARBEIDER = 'chatvarsler.js'

/** Nøkkelen i det lokale lageret for hvilken konto abonnementet på enheten hører til. */
export const EIERNOKKEL = 'ousfar/chatvarsler/eier'

/** Navnet på låsen som lar én operasjon på enheten kjøre om gangen, i alle faner. */
export const LAASNAVN = 'ousfar/chatvarsler/enhet'

/** `Varselserver.lagre`: endepunktet står på en annen konto hos serveren, så abonnementet er ikke lagret for denne. */
export class EndepunktOpptatt extends Error {
  constructor() {
    super('Varsler kan ikke slås på akkurat nå. Prøv igjen.')
    this.name = 'EndepunktOpptatt'
  }
}

const UTEN_LAGER = 'Varsler kan ikke slås på i denne nettleseren, fordi den ikke lagrer valget.'
export const IKKE_AVSLUTTET = 'Nettleseren avsluttet ikke varslene på denne enheten. Prøv igjen, eller slå av varsler for siden i nettleserens innstillinger.'
const SVARER_IKKE = 'Serveren svarte ikke. Prøv igjen.'
const IKKE_LEST = 'Nettleseren svarte ikke om varslene på denne enheten. Prøv igjen.'

/** Abonnementet slik databasen lagrer det. */
export interface Lagretabonnement {
  endepunkt: string
  p256dh: string
  auth: string
}

/** Kallene mot serveren (`api.ts`). */
export interface Varselserver {
  nokkel: () => Promise<string>
  /**
   * Lagrer abonnementet for `bruker`, bare med hens innlogging (`auth/kontobundet.ts`).
   * Står endepunktet på en annen konto hos serveren, kastes {@link EndepunktOpptatt}.
   */
  lagre: (abonnement: Lagretabonnement, bruker: string) => Promise<void>
  /** Sletter abonnementet for `bruker`, bare med hens innlogging. */
  slett: (endepunkt: string, bruker: string) => Promise<void>
}

export interface Enhetsavhengigheter {
  navigator: Navigator
  vindu: Pick<Window, 'matchMedia' | 'isSecureContext'> & { Notification?: typeof Notification; PushManager?: unknown }
  lager: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  server: Varselserver
  /** Kontoen som er logget inn i fanen nå, eller `null`. */
  innlogget: () => Promise<string | null>
  /**
   * Kjører `operasjon` alene blant alle faner i nettleseren, i den rekkefølgen
   * de ber om det (`navigator.locks`), eller `null` når nettleseren ikke kan
   * det: da kan varsler ikke slås på.
   */
  laas: (<T>(operasjon: () => Promise<T>) => Promise<T>) | null
  /** Kaller `lytter` når det lokale lageret er endret i en annen fane (`storage`); gir en funksjon som slutter å lytte. */
  vedLagerendring: (lytter: (nokkel: string | null) => void) => () => void
  /** Hvem varslene kan vise innhold for, lest av tjenestearbeideren (`visning.ts`). */
  visning?: Visningslager
  /**
   * Millisekunder nettleseren får til hvert kall på enheten: å avslutte et
   * abonnement (før tjenestearbeideren avregistreres i stedet), å avregistrere
   * og å lese abonnementet (standard 1000).
   */
  frist?: number
  /** Millisekunder serveren og registreringen av tjenestearbeideren får mens enheten holdes (standard 8000). */
  serverfrist?: number
  /** Adressen tjenestearbeideren hentes fra og gjelder for (mappa `index.html` ligger i). */
  grunnadresse: string
}

/** iPhone og iPad, også iPad som utgir seg for å være en Mac. */
function erIos(navigator: Navigator): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function base64url(buffer: ArrayBuffer | null): string {
  if (!buffer) return ''
  let binar = ''
  for (const b of new Uint8Array(buffer)) binar += String.fromCharCode(b)
  return btoa(binar).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fraBase64url(kodet: string): Uint8Array<ArrayBuffer> {
  const vanlig = kodet.replace(/-/g, '+').replace(/_/g, '/')
  const binar = atob(vanlig + '='.repeat((4 - (vanlig.length % 4)) % 4))
  return Uint8Array.from(binar, (c) => c.charCodeAt(0))
}

/** Abonnementet i formen databasen lagrer. */
export function tilLagret(abonnement: PushSubscription): Lagretabonnement {
  return {
    endepunkt: abonnement.endpoint,
    p256dh: base64url(abonnement.getKey('p256dh')),
    auth: base64url(abonnement.getKey('auth')),
  }
}

export function lagChatvarsler(avh: Enhetsavhengigheter) {
  const { navigator, vindu, server, visning } = avh
  const omfang = new URL('./', avh.grunnadresse).href
  const frist = avh.frist ?? 1000
  const serverfrist = avh.serverfrist ?? 8000

  const lesEier = () => {
    try {
      return avh.lager?.getItem(EIERNOKKEL) ?? null
    } catch {
      return null
    }
  }
  /** Gir `false` når lageret ikke tok imot det: da vet ingen hvem abonnementet hører til. */
  const settEier = (bruker: string | null): boolean => {
    try {
      if (bruker) avh.lager?.setItem(EIERNOKKEL, bruker)
      else avh.lager?.removeItem(EIERNOKKEL)
      const lagret = lesEier() === bruker
      if (lagret) void visning?.skriv({ eier: bruker })
      return lagret
    } catch {
      return false
    }
  }
  // Tjenestearbeideren skal kjenne eieren også fra før.
  void visning?.skriv({ eier: lesEier() })

  // Uten lås eller lager kan ikke fanene vite hvem abonnementet hører til, eller holde seg unna hverandre.
  const stottes = () =>
    vindu.isSecureContext &&
    'serviceWorker' in navigator &&
    vindu.PushManager !== undefined &&
    vindu.Notification !== undefined &&
    avh.laas !== null &&
    avh.lager !== null

  const FORSENT = Symbol('forsent')
  /** `kall`, eller `FORSENT` når det ikke har svart innen `ms`. */
  const innenFrist = <T>(kall: Promise<T>, ms = frist): Promise<T | typeof FORSENT> => {
    let tidtaker: ReturnType<typeof setTimeout> | undefined
    const forsent = new Promise<typeof FORSENT>((ok) => (tidtaker = setTimeout(() => ok(FORSENT), ms)))
    return Promise.race([kall, forsent]).finally(() => clearTimeout(tidtaker))
  }
  /** `kall` innen `ms`, ellers feilen `melding`: enheten holdes aldri av et kall uten svar. */
  const iTide = async <T>(kall: Promise<T>, melding = SVARER_IKKE, ms = serverfrist): Promise<T> => {
    kall.catch(() => undefined)
    const svar = await innenFrist(kall, ms)
    if (svar === FORSENT) throw new Error(melding)
    return svar
  }

  /** Registreringen som gjelder appen, uten å lage en ny. */
  const registrering = async (): Promise<ServiceWorkerRegistration | undefined> =>
    stottes() ? iTide(navigator.serviceWorker.getRegistration(omfang), IKKE_LEST, frist) : undefined

  const abonnementet = async (): Promise<PushSubscription | null> => {
    const reg = await registrering()
    return reg ? iTide(reg.pushManager.getSubscription(), IKKE_LEST, frist) : null
  }

  /**
   * Tilstanden for `bruker`: «på» bare når abonnementet på enheten hører til
   * hen. Et abonnement som hører til en annen konto, eller som ingen vet hvem
   * hører til, er av for `bruker` (synkroniseringen ved innlogging avslutter
   * det).
   */
  async function tilstand(bruker: string): Promise<Varseltilstand> {
    if (!stottes()) return erIos(navigator) ? 'hjemskjerm' : 'ustottet'
    if (vindu.Notification!.permission === 'denied') return 'blokkert'
    if (vindu.Notification!.permission !== 'granted') return 'av'
    return (await abonnementet()) && lesEier() === bruker ? 'pa' : 'av'
  }

  /** Om abonnementet med `endepunkt` fortsatt er på enheten: `null` når nettleseren ikke svarer, som ikke er det samme som borte. */
  const fortsatt = (endepunkt: string): Promise<boolean | null> =>
    abonnementet().then(
      (a) => a?.endpoint === endepunkt,
      () => null,
    )

  /**
   * Avslutter `abonnement` på enheten, uten å vente på serveren: da tar
   * push-tjenesten ikke imot flere varsler til det, også om raden hos serveren
   * står til slettingen kommer frem. Bare `true` fra nettleseren, eller en
   * avlesning som viser at det er borte, regnes som avsluttet. Ellers
   * avregistreres tjenestearbeideren, som tar abonnementet med seg; kan det
   * heller ikke bekreftes, kastes en feil, og eieren står: enheten kan
   * fortsatt få varsler (uten innhold, `visning.ts`), og bryteren sier det.
   * Ellers glemmes eieren, hvis den er den samme som da det begynte.
   */
  async function avsluttLokalt(abonnement: PushSubscription): Promise<void> {
    const eier = lesEier()
    const endepunkt = abonnement.endpoint
    const avsluttet = await innenFrist(abonnement.unsubscribe().catch(() => false))
    if (avsluttet !== true && (await fortsatt(endepunkt)) !== false) {
      const reg = await registrering().catch(() => undefined)
      if (reg) await innenFrist(reg.unregister().catch(() => false))
      if ((await fortsatt(endepunkt)) !== false) throw new Error(IKKE_AVSLUTTET)
    }
    if (lesEier() === eier) settEier(null)
  }

  /**
   * Sletter `endepunkt` hos serveren for `bruker`, bare med hens innlogging.
   * Kallet sendes med en gang og ventes på utenfor låsen, så et kall som
   * henger, aldri holder enheten for den neste.
   */
  const slett = (endepunkt: string, bruker: string): Promise<void> => {
    const kall = server.slett(endepunkt, bruker)
    kall.catch(() => undefined)
    return kall
  }

  /** Om abonnementet på enheten hører til `bruker`, eller ingen. */
  const egetEllerIngens = (bruker: string) => {
    const eier = lesEier()
    return eier === null || eier === bruker
  }

  /** Kalles når enheten kan være endret: etter hver operasjon her, og når eieren er endret i en annen fane. */
  const lyttere = new Set<() => void>()
  const meld = () => {
    for (const l of [...lyttere]) l()
  }
  avh.vedLagerendring((nokkel) => {
    if (nokkel === EIERNOKKEL || nokkel === null) meld()
  })

  /**
   * Én operasjon på enheten om gangen, i rekkefølge og i alle faner
   * (`laas`): påslag, avslag, synkroniseringen ved innlogging og avslutningen
   * ved utlogging krysser aldri hverandre, så en sen operasjon fra en
   * tidligere konto aldri treffer abonnementet til den som er logget inn nå.
   * Uten lås støttes ikke varslene, og operasjonene gjør ingenting.
   */
  const laast = <T>(operasjon: () => Promise<T>): Promise<T> => (avh.laas ? avh.laas(operasjon) : operasjon())
  const etter = <T>(operasjon: () => Promise<T>): Promise<T> => laast(operasjon).finally(meld)

  /** Et abonnement på enheten som ikke hører til `konto` (eller noen, når ingen er logget inn). */
  const fremmed = async (konto: string | null): Promise<PushSubscription | null> => {
    const abonnement = await abonnementet()
    return abonnement && (konto === null || lesEier() !== konto) ? abonnement : null
  }

  /** Abonnerer på nytt med nøkkelen. */
  const nytt = (reg: ServiceWorkerRegistration, nokkel: string) =>
    iTide(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fraBase64url(nokkel) }))

  return {
    tilstand,

    /** Kaller `lytter` når enheten kan være endret (her eller i en annen fane); gir en funksjon som slutter å lytte. */
    lytt: (lytter: () => void): (() => void) => {
      lyttere.add(lytter)
      return () => void lyttere.delete(lytter)
    },

    /**
     * Ber om tillatelse, registrerer tjenestearbeideren, abonnerer og lagrer
     * abonnementet for `bruker`, bare mens hen er logget inn. Det står på
     * først når serveren har det for `bruker`.
     */
    slaPa: (bruker: string): Promise<Varseltilstand> =>
      etter(async () => {
        if (!stottes()) return tilstand(bruker)
        if ((await avh.innlogget()) !== bruker) throw new AnnenKonto()
        const tillatelse =
          vindu.Notification!.permission === 'granted' ? 'granted' : await vindu.Notification!.requestPermission()
        if (tillatelse !== 'granted') return tilstand(bruker)

        const reg = await iTide(navigator.serviceWorker.register(new URL(TJENESTEARBEIDER, avh.grunnadresse).href, { scope: omfang }))
        await iTide(navigator.serviceWorker.ready)
        const nokkel = await iTide(server.nokkel())
        let abonnement = await iTide(reg.pushManager.getSubscription(), IKKE_LEST, frist)
        // Et abonnement som ikke hører til `bruker` (en annen konto sitt, eller
        // ingen vet hvems), eller som har en annen nøkkel (byttet på serveren),
        // brukes ikke: det avsluttes, og et nytt lages.
        if (abonnement && (lesEier() !== bruker || base64url(abonnement.options.applicationServerKey) !== nokkel)) {
          await avsluttLokalt(abonnement)
          abonnement = null
        }
        let eget = abonnement ?? (await nytt(reg, nokkel))
        try {
          try {
            await iTide(server.lagre(tilLagret(eget), bruker))
          } catch (feil) {
            if (!(feil instanceof EndepunktOpptatt)) throw feil
            // Endepunktet står på en annen konto hos serveren: et nytt endepunkt, én gang.
            await avsluttLokalt(eget)
            eget = await nytt(reg, nokkel)
            await iTide(server.lagre(tilLagret(eget), bruker))
          }
        } catch (feil) {
          // Uten rad på serveren for `bruker` kommer det ingen varsler; da skal
          // bryteren ikke stå på. En lagring som kommer frem senere, gjelder et
          // endepunkt som er avsluttet: push-tjenesten avviser det, og serveren
          // sletter raden (`borte`).
          await avsluttLokalt(eget).catch(() => undefined)
          throw feil
        }
        // Logget ut, eller en annen inn, mens det ble lagret: det hører ikke
        // til den som er logget inn nå. Uten eier i lageret vet ingen fane hvem
        // det hører til.
        const feil = (await avh.innlogget()) !== bruker ? new AnnenKonto() : settEier(bruker) ? null : new Error(UTEN_LAGER)
        if (feil) {
          void slett(eget.endpoint, bruker)
          await avsluttLokalt(eget).catch(() => undefined)
          throw feil
        }
        return tilstand(bruker)
      }),

    /**
     * Slår av varslene på enheten for `bruker`, bare mens hen er logget inn;
     * et abonnement som hører til en annen, røres ikke. Enheten avsluttes med
     * en gang; slettingen hos serveren ventes på etter at låsen er sluppet,
     * høyst serverfristen. Tilstanden leses på nytt til slutt, for en annen
     * fane kan ha slått på imens.
     */
    slaAv: async (bruker: string): Promise<Varseltilstand> => {
      const slettinger: Promise<void>[] = []
      await etter(async () => {
        if ((await avh.innlogget()) !== bruker) throw new AnnenKonto()
        const abonnement = await abonnementet()
        if (abonnement && egetEllerIngens(bruker)) {
          slettinger.push(slett(abonnement.endpoint, bruker))
          await avsluttLokalt(abonnement)
        }
      })
      await Promise.all(slettinger.map((kall) => innenFrist(kall, serverfrist)))
      return tilstand(bruker)
    },

    /**
     * Ved innlogging: et abonnement som hører til `bruker`, lagres på nytt
     * (nettleseren kan ha byttet nøklene); et som hører til en annen, eller
     * som står på en annen konto hos serveren, avsluttes.
     */
    synk: (bruker: string): Promise<void> =>
      etter(async () => {
        if ((await avh.innlogget()) !== bruker) return
        const abonnement = await abonnementet()
        if (!abonnement) return
        if (lesEier() !== bruker || vindu.Notification!.permission !== 'granted') return avsluttLokalt(abonnement)
        try {
          await iTide(server.lagre(tilLagret(abonnement), bruker))
        } catch (feil) {
          if (feil instanceof EndepunktOpptatt) return avsluttLokalt(abonnement)
          throw feil
        }
      }),

    /**
     * Før utlogging: ingen varsler til enheten etter at `bruker` har logget
     * ut. Mens hen fortsatt er logget inn, og uten å vente på låsen eller
     * serveren, sendes slettingen hos serveren, og abonnementet avsluttes på
     * enheten. Under låsen avsluttes det som er laget imens (påslag i en annen
     * fane). Kjører det etter at utloggingen er ferdig (fristen gikk),
     * avsluttes abonnementet fortsatt på enheten; har en annen logget inn
     * imens, røres ingenting (synkroniseringen for den nye tar seg av det).
     * Kaster {@link IKKE_AVSLUTTET} når abonnementet ikke kan bekreftes
     * avsluttet.
     */
    vedUtlogging: async (bruker: string): Promise<void> => {
      const slettinger: Promise<void>[] = []
      const forst = (await avh.innlogget()) === bruker ? await abonnementet().catch(() => null) : null
      let lokalt: Promise<void> = Promise.resolve()
      if (forst && egetEllerIngens(bruker)) {
        slettinger.push(slett(forst.endpoint, bruker))
        lokalt = avsluttLokalt(forst).finally(meld)
        lokalt.catch(() => undefined)
      }
      await etter(async () => {
        await lokalt.catch(() => undefined)
        const konto = await avh.innlogget()
        if (konto !== null && konto !== bruker) return
        const abonnement = await abonnementet()
        if (!abonnement || !egetEllerIngens(bruker)) return
        // Et annet abonnement enn det over (laget imens): slettes også, mens hen er logget inn.
        if (konto === bruker && abonnement.endpoint !== forst?.endpoint) slettinger.push(slett(abonnement.endpoint, bruker))
        await avsluttLokalt(abonnement)
      })
      if (forst && (await fortsatt(forst.endpoint)) !== false) throw new Error(IKKE_AVSLUTTET)
      await Promise.all(slettinger)
    },

    /**
     * Om enheten har et abonnement som ikke hører til `konto` (eller noen,
     * når ingen er logget inn): da kan den få varsler (uten innhold) som ingen
     * her har slått på. Lest etter operasjonene som venter; `true` også når
     * nettleseren ikke svarer.
     */
    uavklart: (konto: string | null): Promise<boolean> =>
      laast(() =>
        fremmed(konto).then(
          (a) => a !== null,
          () => true,
        ),
      ),

    /** Avslutter et abonnement på enheten som ikke hører til `konto`, uten serveren (den kontoen er ikke logget inn). */
    ryddEnheten: (konto: string | null): Promise<void> =>
      etter(async () => {
        const abonnement = await fremmed(konto)
        if (abonnement) await avsluttLokalt(abonnement)
      }),
  }
}

export type Chatvarsler = ReturnType<typeof lagChatvarsler>
