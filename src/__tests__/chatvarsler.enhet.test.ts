/**
 * Varslene på enheten (`src/chatvarsler/enhet.ts`) med en falsk nettleser:
 * tilstandene, å slå på og av, kontobytte og utlogging, og at
 * tjenestearbeideren og appen er enige om meldingen og adressene.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { chatadresse } from '@delt/chatvarsel'
import { MAKS_STI, VARSELSTI } from '@delt/enhetsvarsel'
import { AnnenKonto } from '../auth/annenkonto'
import { APNE_MELDING, EIERNOKKEL, lagChatvarsler, TJENESTEARBEIDER, type Lagretabonnement, type Varselserver } from '../chatvarsler/enhet'

const NOKKEL = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
const nokkelbytes = (b64: string) => {
  const vanlig = b64.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(vanlig + '='.repeat((4 - (vanlig.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer
}

function falskAbonnement(endepunkt: string, nokkel = NOKKEL) {
  const a = {
    endpoint: endepunkt,
    options: { applicationServerKey: nokkelbytes(nokkel) },
    getKey: (navn: string) => new Uint8Array(navn === 'auth' ? 16 : 65).fill(7).buffer,
    unsubscribe: vi.fn(async () => {
      abonnert.delete(a)
      return true
    }),
  }
  return a
}
const abonnert = new Set<ReturnType<typeof falskAbonnement>>()

function oppsett({
  tillatelse = 'default' as NotificationPermission,
  svar = 'granted' as NotificationPermission,
  stotte = true,
  ua = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0',
  eier = null as string | null,
  abonnement = null as ReturnType<typeof falskAbonnement> | null,
  /** Kontoen som er logget inn i fanen; kan byttes underveis (`okt.konto`). */
  konto = 'bruker-1' as string | null,
  /** Venter før registreringen hentes, som en treg nettleser. */
  vent = async () => undefined as void,
} = {}) {
  const okt = { konto }
  abonnert.clear()
  if (abonnement) abonnert.add(abonnement)
  let registrert = abonnement !== null
  const lager = new Map<string, string>(eier ? [[EIERNOKKEL, eier]] : [])
  const lagret: Lagretabonnement[] = []
  const slettet: string[] = []
  const server: Varselserver = {
    nokkel: vi.fn(async () => NOKKEL),
    // Som `auth/kontobundet.ts`: bare med innloggingen til den det gjelder.
    lagre: vi.fn(async (a, bruker) => {
      if (okt.konto !== bruker) throw new AnnenKonto()
      lagret.push(a)
    }),
    slett: vi.fn(async (e, bruker) => {
      if (okt.konto !== bruker) throw new AnnenKonto()
      slettet.push(e)
    }),
  }
  const pushManager = {
    getSubscription: async () => [...abonnert][0] ?? null,
    subscribe: vi.fn(async () => {
      const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/ny')
      abonnert.add(a)
      return a
    }),
  }
  const Notification = {
    permission: tillatelse,
    requestPermission: vi.fn(async () => (Notification.permission = svar)),
  }
  const register = vi.fn(async () => {
    registrert = true
    return { pushManager }
  })
  const navigator = {
    userAgent: ua,
    platform: ua.includes('iPhone') ? 'iPhone' : 'Linux x86_64',
    maxTouchPoints: 0,
    ...(stotte && {
      serviceWorker: { register, ready: Promise.resolve(), getRegistration: async () => {
        await vent()
        return registrert ? { pushManager } : undefined
      },
    },
    }),
  } as unknown as Navigator
  const varsler = lagChatvarsler({
    navigator,
    vindu: {
      isSecureContext: true,
      matchMedia: () => ({ matches: false }) as MediaQueryList,
      ...(stotte && { PushManager: {}, Notification: Notification as unknown as typeof globalThis.Notification }),
    },
    lager: { getItem: (k) => lager.get(k) ?? null, setItem: (k, v) => void lager.set(k, v), removeItem: (k) => void lager.delete(k) },
    server,
    innlogget: async () => okt.konto,
    grunnadresse: 'https://ousfar.example/',
  })
  return { varsler, server, lagret, slettet, lager, register, Notification, pushManager, okt }
}

describe('tilstanden', () => {
  it('er «ustottet» uten push i nettleseren, og «hjemskjerm» i Safari på iPhone utenfor Hjem-skjermen', async () => {
    expect(await oppsett({ stotte: false }).varsler.tilstand()).toBe('ustottet')
    expect(await oppsett({ stotte: false, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1' }).varsler.tilstand()).toBe('hjemskjerm')
  })

  it('er «blokkert» når brukeren har sagt nei i nettleseren, og «av» før noe er valgt', async () => {
    expect(await oppsett({ tillatelse: 'denied' }).varsler.tilstand()).toBe('blokkert')
    expect(await oppsett().varsler.tilstand()).toBe('av')
    expect(await oppsett({ tillatelse: 'granted' }).varsler.tilstand()).toBe('av')
  })
})

describe('å slå på og av', () => {
  it('ber om tillatelse, registrerer tjenestearbeideren, abonnerer med nøkkelen fra serveren og lagrer abonnementet', async () => {
    const o = oppsett()
    expect(await o.varsler.slaPa('bruker-1')).toBe('pa')
    expect(o.Notification.requestPermission).toHaveBeenCalledOnce()
    expect(o.register).toHaveBeenCalledWith(`https://ousfar.example/${TJENESTEARBEIDER}`, { scope: 'https://ousfar.example/' })
    expect(o.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) })
    expect(o.lagret).toEqual([{ endepunkt: 'https://fcm.googleapis.com/fcm/send/ny', p256dh: expect.stringMatching(/^[A-Za-z0-9_-]{87}$/), auth: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) }])
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-1')
    // Bare med innloggingen til den som slo på (`auth/kontobundet.ts`).
    expect(o.server.lagre).toHaveBeenCalledWith(expect.anything(), 'bruker-1')
  })

  it('knytter ikke abonnementet til en annen konto som har logget inn imens', async () => {
    const o = oppsett()
    // Kontoen er byttet før abonnementet lagres: kallet sendes ikke (`AnnenKonto`).
    vi.mocked(o.server.lagre).mockRejectedValueOnce(new Error('Du er ikke lenger logget inn som den som gjorde valget, så det er ikke lagret.'))
    await expect(o.varsler.slaPa('bruker-1')).rejects.toThrow('ikke lenger logget inn')
    expect(await o.varsler.tilstand()).toBe('av')
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
    expect(o.lagret).toEqual([])
  })

  it('abonnerer ikke når brukeren sier nei', async () => {
    const o = oppsett({ svar: 'denied' })
    expect(await o.varsler.slaPa('bruker-1')).toBe('blokkert')
    expect(o.pushManager.subscribe).not.toHaveBeenCalled()
    expect(o.lagret).toEqual([])
  })

  it('avslutter abonnementet igjen når serveren ikke lagrer det, så bryteren ikke står på', async () => {
    const o = oppsett()
    vi.mocked(o.server.lagre).mockRejectedValueOnce(new Error('nettverk'))
    await expect(o.varsler.slaPa('bruker-1')).rejects.toThrow('nettverk')
    expect(await o.varsler.tilstand()).toBe('av')
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
  })

  it('lager et nytt abonnement når serveren har byttet nøkkel', async () => {
    const gammelt = falskAbonnement('https://fcm.googleapis.com/fcm/send/gammelt', 'AAAA')
    const o = oppsett({ tillatelse: 'granted', abonnement: gammelt })
    await o.varsler.slaPa('bruker-1')
    expect(gammelt.unsubscribe).toHaveBeenCalled()
    expect(o.lagret.map((a) => a.endepunkt)).toEqual(['https://fcm.googleapis.com/fcm/send/ny'])
  })

  it('slår av: sletter på serveren, avslutter på enheten og glemmer eieren', async () => {
    const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
    const o = oppsett({ tillatelse: 'granted', abonnement: a, eier: 'bruker-1' })
    expect(await o.varsler.slaAv('bruker-1')).toBe('av')
    expect(o.slettet).toEqual([a.endpoint])
    expect(a.unsubscribe).toHaveBeenCalled()
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
  })

  it('avslutter på enheten og glemmer eieren også når serveren ikke svarer', async () => {
    const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
    const o = oppsett({ tillatelse: 'granted', abonnement: a, eier: 'bruker-1' })
    vi.mocked(o.server.slett).mockRejectedValueOnce(new Error('nettverk'))
    await expect(o.varsler.vedUtlogging('bruker-1')).rejects.toThrow('nettverk')
    expect(a.unsubscribe).toHaveBeenCalled()
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
    expect(await o.varsler.tilstand()).toBe('av')
  })

  it('logger ut på samme måte', async () => {
    const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
    const o = oppsett({ tillatelse: 'granted', abonnement: a, eier: 'bruker-1' })
    await o.varsler.vedUtlogging('bruker-1')
    expect(o.slettet).toEqual([a.endpoint])
    expect(await o.varsler.tilstand()).toBe('av')
  })
})

describe('ved innlogging', () => {
  it('lagrer abonnementet på nytt for den det hører til', async () => {
    const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
    const o = oppsett({ tillatelse: 'granted', abonnement: a, eier: 'bruker-1' })
    await o.varsler.synk('bruker-1')
    expect(o.lagret.map((x) => x.endepunkt)).toEqual([a.endpoint])
    expect(a.unsubscribe).not.toHaveBeenCalled()
  })

  it('avslutter et abonnement som hører til en annen konto, uten å lagre det for den nye', async () => {
    for (const eier of ['bruker-1', null]) {
      const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
      const o = oppsett({ tillatelse: 'granted', abonnement: a, eier, konto: 'bruker-2' })
      await o.varsler.synk('bruker-2')
      expect(a.unsubscribe).toHaveBeenCalled()
      expect(o.lagret).toEqual([])
      expect(o.slettet).toEqual([])
    }
  })

  it('gjør ingenting uten abonnement', async () => {
    const o = oppsett({ tillatelse: 'granted' })
    await o.varsler.synk('bruker-1')
    expect(o.server.lagre).not.toHaveBeenCalled()
  })
})

describe('kontobytte mens noe pågår på enheten', () => {
  /** En port som holder til den åpnes. */
  function port() {
    let apne: () => void = () => undefined
    const venter = new Promise<void>((r) => (apne = r))
    return { vent: () => venter, apne: () => apne() }
  }

  it('lar ikke en påslåing knytte abonnementet til den som var logget inn, når en annen har logget inn imens', async () => {
    const o = oppsett()
    let slipp: () => void = () => undefined
    vi.mocked(o.server.nokkel).mockImplementationOnce(() => new Promise((r) => (slipp = () => r(NOKKEL))))
    const pa = o.varsler.slaPa('bruker-1')
    await vi.waitFor(() => expect(o.server.nokkel).toHaveBeenCalled())
    // Utlogget (tidsfristen på tre sekunder er gått), og bruker-2 logger inn.
    o.okt.konto = 'bruker-2'
    const synk = o.varsler.synk('bruker-2')
    slipp()
    await expect(pa).rejects.toBeInstanceOf(AnnenKonto)
    await synk
    // Ingenting lagret for noen, ingen eier, og abonnementet er avsluttet.
    expect(o.lagret).toEqual([])
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
    expect(await o.varsler.tilstand()).toBe('av')
    // Bruker-2 slår på: abonnementet er hens.
    expect(await o.varsler.slaPa('bruker-2')).toBe('pa')
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
  })

  it('lar ikke en sen avslåing eller utlogging treffe abonnementet til den som har logget inn etterpå', async () => {
    const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
    const p = port()
    const o = oppsett({ tillatelse: 'granted', abonnement: a, eier: 'bruker-1', vent: p.vent })
    // Bruker-1 slår av og logger ut mens nettleseren er treg.
    const av = o.varsler.slaAv('bruker-1')
    const ut = o.varsler.vedUtlogging('bruker-1')
    // Utloggingen går etter tre sekunder uansett; bruker-2 logger inn og slår på.
    o.okt.konto = 'bruker-2'
    const synk = o.varsler.synk('bruker-2')
    const pa = o.varsler.slaPa('bruker-2')
    p.apne()
    await Promise.allSettled([av, ut, synk])
    expect(await pa).toBe('pa')
    // Bruker-1 sitt abonnement er avsluttet på enheten, men ikke slettet med bruker-2 sin innlogging.
    expect(a.unsubscribe).toHaveBeenCalled()
    expect(o.slettet).toEqual([])
    expect(vi.mocked(o.server.slett).mock.calls.every(([, b]) => b === 'bruker-1')).toBe(true)
    // Bruker-2 sitt abonnement står, og er hens.
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
    expect(await o.varsler.tilstand()).toBe('pa')
    expect(o.lagret.map((x) => x.endepunkt)).toEqual(['https://fcm.googleapis.com/fcm/send/ny'])
    // En ny, sen avslåing eller utlogging fra bruker-1 rører det ikke.
    await o.varsler.slaAv('bruker-1')
    await o.varsler.vedUtlogging('bruker-1')
    expect(await o.varsler.tilstand()).toBe('pa')
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
  })

  it('gjør én operasjon om gangen, i den rekkefølgen de ble satt i gang', async () => {
    const a = falskAbonnement('https://fcm.googleapis.com/fcm/send/a')
    const p = port()
    const o = oppsett({ tillatelse: 'granted', abonnement: a, eier: 'bruker-1', vent: p.vent })
    const rekkefolge: string[] = []
    const av = o.varsler.slaAv('bruker-1').then(() => rekkefolge.push('av'))
    const pa = o.varsler.slaPa('bruker-1').then(() => rekkefolge.push('på'))
    p.apne()
    await Promise.all([av, pa])
    expect(rekkefolge).toEqual(['av', 'på'])
    expect(await o.varsler.tilstand()).toBe('pa')
  })
})

describe('tjenestearbeideren', () => {
  const kilde = readFileSync(resolve(__dirname, '../../public/chatvarsler.js'), 'utf8')
  const sti = new RegExp(/const STI = \/(.+)\/\n/.exec(kilde)![1]!)
  const maks = Number(/const MAKS_STI = (\d+)/.exec(kilde)![1])

  it('sender meldingen appen lytter etter', () => {
    expect(kilde).toContain(`const MELDING = '${APNE_MELDING}'`)
  })

  it('åpner de samme adressene som databasen og Edge-funksjonen godtar, og ingen andre', () => {
    expect(sti.source).toBe(VARSELSTI.source)
    expect(maks).toBe(MAKS_STI)
    const id = '0f8e3c1a-1111-4222-8333-944445555666'
    for (const type of ['gruppe', 'direkte'] as const) expect(sti.test(chatadresse({ type, id }))).toBe(true)
    expect(sti.test(chatadresse())).toBe(true)
    for (const fremmed of ['https://evil.example/#/chat', 'javascript:alert(1)', '#/chat?x=1', '#/chat gruppe', '//evil.example', '']) {
      expect(sti.test(fremmed), fremmed).toBe(false)
    }
  })

  it('lar seg kjøre, og åpner adressen i varselet eller forsiden når adressen ikke er godkjent', async () => {
    const lyttere: Record<string, (h: unknown) => void> = {}
    const apnet: string[] = []
    const self = {
      registration: { scope: 'https://ousfar.example/' },
      clients: { matchAll: async () => [], openWindow: async (url: string) => apnet.push(url), claim: async () => undefined },
      skipWaiting: async () => undefined,
      addEventListener: (navn: string, f: (h: unknown) => void) => (lyttere[navn] = f),
    }
    new Function('self', kilde)(self)
    const trykk = async (sti: unknown) => {
      let venter: Promise<unknown> = Promise.resolve()
      lyttere.notificationclick!({ notification: { close: () => undefined, data: { sti } }, waitUntil: (p: Promise<unknown>) => (venter = p) })
      await venter
    }
    await trykk('#/chat/gruppe/0f8e3c1a-1111-4222-8333-944445555666')
    await trykk('javascript:alert(1)')
    expect(apnet).toEqual(['https://ousfar.example/#/chat/gruppe/0f8e3c1a-1111-4222-8333-944445555666', 'https://ousfar.example/#/'])
  })

  it('mellomlagrer ingenting og svarer ikke på forespørsler', () => {
    expect(kilde).not.toMatch(/addEventListener\('fetch'|caches\./)
  })
})
