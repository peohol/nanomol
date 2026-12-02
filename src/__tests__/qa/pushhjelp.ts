/**
 * Push i nettleserkontrollene i det lokale testmiljøet (docs/qa-testmiljo.md),
 * felles for chatvarslene og kalenderens varsler:
 *
 * - Edge-funksjonen `chatvarsel` finnes ikke lokalt, så nøkkelen den ville
 *   gitt, lages her, og kallet besvares i nettleseren.
 * - Push-tjenesten (FCM) kan ikke nås, og Chromium avviser da abonnementet.
 *   Abonnementet lages derfor i nettleseren av skriptet, med ekte nøkler og
 *   et nytt endepunkt for hvert abonnement (ett om gangen, som i nettleseren), og huskes i det lokale lageret
 *   slik nettleseren husker sitt (felles for alle faner i konteksten). Mens
 *   `HOLD` står i lageret, venter avslutningen av et abonnement, som en treg
 *   nettleser; mens `AVVIS` står, avviser nettleseren både avslutningen og
 *   avregistreringen av tjenestearbeideren. Som i nettleseren tar en
 *   avregistrert tjenestearbeider abonnementet med seg.
 */
import { randomBytes, webcrypto } from 'node:crypto'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Kontekst = any

/** Nøkkelen i det lokale lageret som holder avslutningen av abonnementet til den fjernes. */
export const HOLD = 'qa-hold'
/** Nøkkelen i det lokale lageret som får nettleseren til å avvise avslutningen og avregistreringen. */
export const AVVIS = 'qa-avvis'
/** Nøkkelen i det lokale lageret for abonnementet på enheten. */
export const ABONNEMENT = 'qa-pushabonnement'

/** Svarer på `chatvarsel` med en VAPID-nøkkel laget her; gir handlingene som ble bedt om, og den offentlige nøkkelen. */
export async function nokkeltjeneste(kontekst: Kontekst): Promise<{ kall: string[]; nokkel: string }> {
  const par = (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair
  const offentlig = Buffer.from(await webcrypto.subtle.exportKey('raw', par.publicKey)).toString('base64url')
  const kall: string[] = []
  await kontekst.route('**/functions/v1/chatvarsel', async (route: Kontekst) => {
    const kropp = route.request().postDataJSON() as { handling?: string }
    kall.push(kropp.handling ?? 'send')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(kropp.handling === 'nokkel' ? { nokkel: offentlig } : { sendt: 0 }) })
  })
  return { kall, nokkel: offentlig }
}

/** Endepunktet push-tjenesten leverer til fra `side` nå, eller `null` når abonnementet er avsluttet. */
export async function levertTil(side: Kontekst): Promise<string | null> {
  return side.evaluate((n: string) => (JSON.parse(localStorage.getItem(n) ?? 'null') as { endepunkt: string } | null)?.endepunkt ?? null, ABONNEMENT)
}

/** Push-tjenesten i nettleseren, for alle sider i konteksten (se over). */
export async function falskPushtjeneste(kontekst: Kontekst): Promise<void> {
  const ua = (await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
  const falskt = {
    grunn: `https://fcm.googleapis.com/fcm/send/qa-${randomBytes(8).toString('hex')}`,
    p256dh: [...new Uint8Array(await webcrypto.subtle.exportKey('raw', ua.publicKey))],
    auth: [...randomBytes(16)],
    abonnement: ABONNEMENT,
    hold: HOLD,
    avvis: AVVIS,
  }
  await kontekst.addInitScript((f: typeof falskt) => {
    // Rammer uten push (som en tom ramme som ikke er en sikker sammenheng) får ingen etterligning.
    if (typeof ServiceWorkerRegistration === 'undefined' || typeof PushManager === 'undefined') return
    type Lagret = { endepunkt: string; nokkel: number[] }
    const les = (): Lagret | null => JSON.parse(localStorage.getItem(f.abonnement) ?? 'null')
    const avvis = () => {
      if (localStorage.getItem(f.avvis)) throw new DOMException('Avvist i testmiljøet.', 'InvalidStateError')
    }
    const lag = (lagret: Lagret) => ({
      endpoint: lagret.endepunkt,
      options: { applicationServerKey: new Uint8Array(lagret.nokkel).buffer, userVisibleOnly: true },
      getKey: (navn: string) => new Uint8Array(navn === 'auth' ? f.auth : f.p256dh).buffer,
      unsubscribe: async () => {
        avvis()
        while (localStorage.getItem(f.hold)) await new Promise((ok) => setTimeout(ok, 100))
        if (les()?.endepunkt === lagret.endepunkt) localStorage.removeItem(f.abonnement)
        return true
      },
    })
    const avregistrer = ServiceWorkerRegistration.prototype.unregister
    ServiceWorkerRegistration.prototype.unregister = async function () {
      avvis()
      localStorage.removeItem(f.abonnement)
      return avregistrer.call(this)
    }
    PushManager.prototype.getSubscription = async function () {
      const lagret = les()
      return (lagret ? lag(lagret) : null) as unknown as PushSubscription
    }
    // Som i nettleseren: ett abonnement per registrering. Med den samme nøkkelen gis det som finnes, med en annen avvises det.
    PushManager.prototype.subscribe = async function (valg?: PushSubscriptionOptionsInit) {
      const nokkel = [...new Uint8Array(valg!.applicationServerKey as ArrayBuffer)]
      const finnes = les()
      if (finnes) {
        if (finnes.nokkel.length === nokkel.length && finnes.nokkel.every((b, i) => b === nokkel[i])) return lag(finnes) as unknown as PushSubscription
        throw new DOMException('Et abonnement med en annen nøkkel finnes alt.', 'InvalidStateError')
      }
      const n = Number(localStorage.getItem(`${f.abonnement}-n`) ?? '0') + 1
      localStorage.setItem(`${f.abonnement}-n`, String(n))
      const lagret = { endepunkt: `${f.grunn}-${n}`, nokkel }
      localStorage.setItem(f.abonnement, JSON.stringify(lagret))
      return lag(lagret) as unknown as PushSubscription
    }
  }, falskt)
}

/**
 * Varsler som kan slås på i alle sider i konteksten: tillatelsen, nøkkelen og
 * push-tjenesten over. Gjelder sider som lastes etterpå (last en åpen side på nytt).
 */
export async function medPush(kontekst: Kontekst): Promise<{ kall: string[]; nokkel: string }> {
  await kontekst.grantPermissions(['notifications'])
  const nokkel = await nokkeltjeneste(kontekst)
  await falskPushtjeneste(kontekst)
  return nokkel
}
