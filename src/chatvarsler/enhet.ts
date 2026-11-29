/**
 * Varslene om nye chatmeldinger på denne enheten (docs/chatvarsler.md):
 * tjenestearbeideren, tillatelsen i nettleseren og abonnementet hos
 * push-tjenesten, og hvem på enheten det hører til.
 *
 * Valget er per enhet: å slå på her gir varsler bare i denne nettleseren.
 * Abonnementet avsluttes når brukeren slår av eller logger ut, og når en
 * annen konto logger inn i den samme nettleseren.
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

/** Abonnementet slik databasen lagrer det. */
export interface Lagretabonnement {
  endepunkt: string
  p256dh: string
  auth: string
}

/** Kallene mot serveren (`api.ts`). */
export interface Varselserver {
  nokkel: () => Promise<string>
  /** Lagrer abonnementet for `bruker`, bare med hens innlogging (`auth/kontobundet.ts`). */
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
  const settEier = (bruker: string | null) => {
    try {
      if (bruker) avh.lager?.setItem(EIERNOKKEL, bruker)
      else avh.lager?.removeItem(EIERNOKKEL)
    } catch {
      // Uten lager: abonnementet regnes som en annens neste gang, og avsluttes.
    }
  }

  const stottes = () =>
    vindu.isSecureContext && 'serviceWorker' in navigator && vindu.PushManager !== undefined && vindu.Notification !== undefined

  /** Registreringen som gjelder appen, uten å lage en ny. */
  const registrering = async (): Promise<ServiceWorkerRegistration | undefined> =>
    stottes() ? navigator.serviceWorker.getRegistration(omfang) : undefined

  const abonnementet = async (): Promise<PushSubscription | null> => (await registrering())?.pushManager.getSubscription() ?? null

  async function tilstand(): Promise<Varseltilstand> {
    if (!stottes()) return erIos(navigator) ? 'hjemskjerm' : 'ustottet'
    if (vindu.Notification!.permission === 'denied') return 'blokkert'
    if (vindu.Notification!.permission !== 'granted') return 'av'
    return (await abonnementet()) ? 'pa' : 'av'
  }

  /**
   * Avslutter `abonnement` (og ikke et annet som kan ha kommet til imens),
   * og sletter det på serveren for `slettFor`, bare med hens innlogging.
   */
  async function avslutt(abonnement: PushSubscription, slettFor: string | null): Promise<void> {
    try {
      if (slettFor) await server.slett(abonnement.endpoint, slettFor)
    } finally {
      // Også når serveren ikke svarer: enheten skal ikke få flere varsler.
      try {
        await abonnement.unsubscribe()
      } finally {
        settEier(null)
      }
    }
  }

  /** Om abonnementet på enheten hører til `bruker`, eller ingen. */
  const egetEllerIngens = (bruker: string) => {
    const eier = lesEier()
    return eier === null || eier === bruker
  }

  /**
   * Én operasjon på enheten om gangen, i rekkefølge: påslag, avslag,
   * synkroniseringen ved innlogging og avslutningen ved utlogging krysser
   * aldri hverandre, så en sen operasjon fra en tidligere konto aldri treffer
   * abonnementet til den som er logget inn nå.
   */
  let ko: Promise<unknown> = Promise.resolve()
  const etter = <T>(operasjon: () => Promise<T>): Promise<T> => {
    const neste = ko.then(operasjon)
    ko = neste.catch(() => undefined)
    return neste
  }

  return {
    tilstand,

    /**
     * Ber om tillatelse, registrerer tjenestearbeideren, abonnerer og lagrer
     * abonnementet for `bruker`, bare mens hen er logget inn.
     */
    slaPa: (bruker: string): Promise<Varseltilstand> =>
      etter(async () => {
        if (!stottes()) return tilstand()
        if ((await avh.innlogget()) !== bruker) throw new AnnenKonto()
        const tillatelse =
          vindu.Notification!.permission === 'granted' ? 'granted' : await vindu.Notification!.requestPermission()
        if (tillatelse !== 'granted') return tilstand()

        const reg = await navigator.serviceWorker.register(new URL(TJENESTEARBEIDER, avh.grunnadresse).href, { scope: omfang })
        await navigator.serviceWorker.ready
        const nokkel = await server.nokkel()
        let abonnement = await reg.pushManager.getSubscription()
        // Et abonnement med en annen nøkkel (byttet på serveren) virker ikke; da lages et nytt.
        if (abonnement && base64url(abonnement.options.applicationServerKey) !== nokkel) {
          await abonnement.unsubscribe()
          abonnement = null
        }
        abonnement ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fraBase64url(nokkel) })
        const eget = abonnement
        try {
          await server.lagre(tilLagret(eget), bruker)
        } catch (feil) {
          // Uten rad på serveren kommer det ingen varsler; da skal bryteren ikke stå på.
          await avslutt(eget, null).catch(() => undefined)
          throw feil
        }
        // Logget ut, eller en annen inn, mens det ble lagret: det hører ikke til den som er logget inn nå.
        if ((await avh.innlogget()) !== bruker) {
          await avslutt(eget, bruker).catch(() => undefined)
          throw new AnnenKonto()
        }
        settEier(bruker)
        return tilstand()
      }),

    /** Slår av varslene på enheten for `bruker`; et abonnement som hører til en annen, røres ikke. */
    slaAv: (bruker: string): Promise<Varseltilstand> =>
      etter(async () => {
        const abonnement = await abonnementet()
        if (abonnement && egetEllerIngens(bruker)) await avslutt(abonnement, bruker)
        return tilstand()
      }),

    /**
     * Ved innlogging: et abonnement som hører til `bruker`, lagres på nytt
     * (nettleseren kan ha byttet nøklene); et som hører til en annen, avsluttes.
     */
    synk: (bruker: string): Promise<void> =>
      etter(async () => {
        if ((await avh.innlogget()) !== bruker) return
        const abonnement = await abonnementet()
        if (!abonnement) return
        if (lesEier() === bruker && vindu.Notification!.permission === 'granted') {
          await server.lagre(tilLagret(abonnement), bruker)
        } else {
          await avslutt(abonnement, null)
        }
      }),

    /** Før utlogging: ingen varsler til enheten etter at `bruker` har logget ut. */
    vedUtlogging: (bruker: string): Promise<void> =>
      etter(async () => {
        const abonnement = await abonnementet()
        if (abonnement && egetEllerIngens(bruker)) await avslutt(abonnement, bruker)
      }),
  }
}

export type Chatvarsler = ReturnType<typeof lagChatvarsler>
