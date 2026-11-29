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
 *
 * Nettleseren nås bare gjennom `Enhetsavhengigheter`, så logikken kan prøves
 * uten en ekte nettleser.
 */
import { AnnenKonto } from '../auth/annenkonto'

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
  const { navigator, vindu, server } = avh
  const omfang = new URL('./', avh.grunnadresse).href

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
      return lesEier() === bruker
    } catch {
      return false
    }
  }

  // Uten lås eller lager kan ikke fanene vite hvem abonnementet hører til, eller holde seg unna hverandre.
  const stottes = () =>
    vindu.isSecureContext &&
    'serviceWorker' in navigator &&
    vindu.PushManager !== undefined &&
    vindu.Notification !== undefined &&
    avh.laas !== null &&
    avh.lager !== null

  /** Registreringen som gjelder appen, uten å lage en ny. */
  const registrering = async (): Promise<ServiceWorkerRegistration | undefined> =>
    stottes() ? navigator.serviceWorker.getRegistration(omfang) : undefined

  const abonnementet = async (): Promise<PushSubscription | null> => (await registrering())?.pushManager.getSubscription() ?? null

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

  /**
   * Avslutter `abonnement` (og ikke et annet som kan ha kommet til imens),
   * og sletter det på serveren for `slettFor`, bare med hens innlogging.
   * Eieren glemmes bare hvis den er den samme som da det begynte.
   */
  async function avslutt(abonnement: PushSubscription, slettFor: string | null): Promise<void> {
    const eier = lesEier()
    try {
      if (slettFor) await server.slett(abonnement.endpoint, slettFor)
    } finally {
      // Også når serveren ikke svarer: enheten skal ikke få flere varsler.
      try {
        await abonnement.unsubscribe()
      } finally {
        if (lesEier() === eier) settEier(null)
      }
    }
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
  const etter = <T>(operasjon: () => Promise<T>): Promise<T> => (avh.laas ? avh.laas(operasjon) : operasjon()).finally(meld)

  /** Abonnerer på nytt med nøkkelen. */
  const nytt = (reg: ServiceWorkerRegistration, nokkel: string) =>
    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fraBase64url(nokkel) })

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

        const reg = await navigator.serviceWorker.register(new URL(TJENESTEARBEIDER, avh.grunnadresse).href, { scope: omfang })
        await navigator.serviceWorker.ready
        const nokkel = await server.nokkel()
        let abonnement = await reg.pushManager.getSubscription()
        // Et abonnement som ikke hører til `bruker` (en annen konto sitt, eller
        // ingen vet hvems), eller som har en annen nøkkel (byttet på serveren),
        // brukes ikke: det avsluttes, og et nytt lages.
        if (abonnement && (lesEier() !== bruker || base64url(abonnement.options.applicationServerKey) !== nokkel)) {
          await avslutt(abonnement, null)
          abonnement = null
        }
        let eget = abonnement ?? (await nytt(reg, nokkel))
        try {
          try {
            await server.lagre(tilLagret(eget), bruker)
          } catch (feil) {
            if (!(feil instanceof EndepunktOpptatt)) throw feil
            // Endepunktet står på en annen konto hos serveren: et nytt endepunkt, én gang.
            await eget.unsubscribe()
            eget = await nytt(reg, nokkel)
            await server.lagre(tilLagret(eget), bruker)
          }
        } catch (feil) {
          // Uten rad på serveren for `bruker` kommer det ingen varsler; da skal bryteren ikke stå på.
          await avslutt(eget, null).catch(() => undefined)
          throw feil
        }
        // Logget ut, eller en annen inn, mens det ble lagret: det hører ikke
        // til den som er logget inn nå. Uten eier i lageret vet ingen fane hvem
        // det hører til.
        const feil = (await avh.innlogget()) !== bruker ? new AnnenKonto() : settEier(bruker) ? null : new Error(UTEN_LAGER)
        if (feil) {
          await avslutt(eget, bruker).catch(() => undefined)
          throw feil
        }
        return tilstand(bruker)
      }),

    /** Slår av varslene på enheten for `bruker`, bare mens hen er logget inn; et abonnement som hører til en annen, røres ikke. */
    slaAv: (bruker: string): Promise<Varseltilstand> =>
      etter(async () => {
        if ((await avh.innlogget()) !== bruker) throw new AnnenKonto()
        const abonnement = await abonnementet()
        if (abonnement && egetEllerIngens(bruker)) await avslutt(abonnement, bruker)
        return tilstand(bruker)
      }),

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
        if (lesEier() !== bruker || vindu.Notification!.permission !== 'granted') return avslutt(abonnement, null)
        try {
          await server.lagre(tilLagret(abonnement), bruker)
        } catch (feil) {
          if (feil instanceof EndepunktOpptatt) return avslutt(abonnement, null)
          throw feil
        }
      }),

    /**
     * Før utlogging: ingen varsler til enheten etter at `bruker` har logget
     * ut. Kjører den etter at utloggingen er ferdig (fristen gikk), avsluttes
     * abonnementet fortsatt på enheten; har en annen logget inn imens, røres
     * ingenting (synkroniseringen for den nye tar seg av det).
     */
    vedUtlogging: (bruker: string): Promise<void> =>
      etter(async () => {
        const konto = await avh.innlogget()
        if (konto !== null && konto !== bruker) return
        const abonnement = await abonnementet()
        if (abonnement && egetEllerIngens(bruker)) await avslutt(abonnement, konto)
      }),
  }
}

export type Chatvarsler = ReturnType<typeof lagChatvarsler>
