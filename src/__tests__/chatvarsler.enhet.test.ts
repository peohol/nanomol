/**
 * Varslene på enheten (`src/chatvarsler/enhet.ts`) med en falsk nettleser
 * (`hjelp/pushnettleser.ts`): tilstandene, å slå på og av, kontobytte og
 * utlogging, også i to faner som deler abonnementet, og at
 * tjenestearbeideren og appen er enige om meldingen og adressene.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { chatadresse } from '@delt/chatvarsel'
import { IDBFactory } from 'fake-indexeddb'
import { delAvAppen, FAST_VARSEL, MAKS_STI, MAKS_TEKST, MAKS_TITTEL, tilEnheten, VARSELMERKE, VARSELSTI } from '@delt/enhetsvarsel'
import { BINDINGSBASE, BINDINGSLAGER, BINDINGSNOKKEL, bindEnheten, bindingFor, lesBinding, losEnheten } from '../chatvarsler/binding'
import { AnnenKonto } from '../auth/annenkonto'
import { APNE_MELDING, EIERNOKKEL, erAndroid, IKKE_AVSLUTTET, IKKE_PROVEVARSEL, PROVEVARSEL, TIDLIGERE_EIERNOKKEL, TJENESTEARBEIDER } from '../chatvarsler/enhet'
import { kalenderadresse, lesRute } from '../domain/rute'
import { falskNettleser, NOKKEL, NYTT, port, type Nettleseroppsett } from './hjelp/pushnettleser'

const A = 'https://fcm.googleapis.com/fcm/send/a'
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Nettleseren med én fane. */
function oppsett(o: Nettleseroppsett = {}) {
  const n = falskNettleser(o)
  return { ...n, varsler: n.fane() }
}

describe('prøvevarselet', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Mobile Safari/537.36'

  it('kjenner Android, og bare Android', () => {
    expect(erAndroid({ userAgent: ANDROID })).toBe(true)
    expect(erAndroid({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1' })).toBe(false)
    expect(erAndroid({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0' })).toBe(false)
    expect(oppsett({ ua: ANDROID }).varsler.android()).toBe(true)
  })

  it('vises fra tjenestearbeideren som står, med sitt eget merke og uten mottaker', async () => {
    const o = oppsett({ tillatelse: 'granted', ua: ANDROID })
    await o.varsler.slaPa('bruker-1')
    await o.varsler.provevarsel()
    const v = o.vist.find((x) => x.tittel === PROVEVARSEL.tittel)
    expect(v?.valg).toMatchObject({ body: PROVEVARSEL.tekst, tag: PROVEVARSEL.merke, renotify: true, data: { sti: '#/' } })
    expect(JSON.stringify(v?.valg)).not.toMatch(/mottaker/)
  })

  it('sier fra uten tjenestearbeider', async () => {
    await expect(oppsett({ ua: ANDROID }).varsler.provevarsel()).rejects.toThrow(IKKE_PROVEVARSEL)
  })
})

describe('tilstanden', () => {
  it('er «ustottet» uten push i nettleseren, og «hjemskjerm» i Safari på iPhone utenfor Hjem-skjermen', async () => {
    expect(await oppsett({ stotte: false }).varsler.tilstand('bruker-1')).toBe('ustottet')
    expect(await oppsett({ stotte: false, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1' }).varsler.tilstand('bruker-1')).toBe('hjemskjerm')
  })

  it('er «ustottet» i Firefox, som ikke har grunnlag for overføringen, og et abonnement som står der, avsluttes og slettes', async () => {
    const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
    const o = oppsett({ tillatelse: 'granted', ua: firefox })
    expect(await o.varsler.tilstand('bruker-1')).toBe('ustottet')
    expect(await o.varsler.slaPa('bruker-1')).toBe('ustottet')
    expect(o.register).not.toHaveBeenCalled()
    expect(o.pushManager.subscribe).not.toHaveBeenCalled()

    const m = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, ua: firefox })
    await m.fane().synk('bruker-1')
    expect(m.levert(A)).toBe(false)
    await vi.waitFor(() => expect(m.hosServeren.has(A)).toBe(false))
  })

  it('er «ustottet» uten lås mellom fanene, og da gjør ingen operasjon noe', async () => {
    const o = oppsett({ utenLaas: true, tillatelse: 'granted' })
    expect(await o.varsler.tilstand('bruker-1')).toBe('ustottet')
    expect(await o.varsler.slaPa('bruker-1')).toBe('ustottet')
    expect(o.register).not.toHaveBeenCalled()
  })

  it('er «blokkert» når brukeren har sagt nei i nettleseren, og «av» før noe er valgt', async () => {
    expect(await oppsett({ tillatelse: 'denied' }).varsler.tilstand('bruker-1')).toBe('blokkert')
    expect(await oppsett().varsler.tilstand('bruker-1')).toBe('av')
    expect(await oppsett({ tillatelse: 'granted' }).varsler.tilstand('bruker-1')).toBe('av')
  })

  it('er «på» bare for kontoen abonnementet hører til: en annen kontos, eller et ingen vet hvem hører til, er av', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1' })
    expect(await o.varsler.tilstand('bruker-1')).toBe('pa')
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
    o.lager.clear()
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
  })
})

describe('å slå på og av', () => {
  it('ber om tillatelse, registrerer tjenestearbeideren, abonnerer med nøkkelen fra serveren og lagrer abonnementet', async () => {
    const o = oppsett()
    expect(await o.varsler.slaPa('bruker-1')).toBe('pa')
    expect(o.Notification.requestPermission).toHaveBeenCalledOnce()
    expect(o.register).toHaveBeenCalledWith(`https://ousfar.example/${TJENESTEARBEIDER}`, { scope: 'https://ousfar.example/' })
    expect(o.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) })
    expect(o.lagret).toEqual([{ endepunkt: NYTT, p256dh: expect.stringMatching(/^[A-Za-z0-9_-]{87}$/), auth: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) }])
    expect(o.eier()).toBe('bruker-1')
    // Bare med innloggingen til den som slo på (`auth/kontobundet.ts`).
    expect(o.server.lagre).toHaveBeenCalledWith(expect.anything(), 'bruker-1')
  })

  it('knytter ikke abonnementet til en annen konto som har logget inn imens', async () => {
    const o = oppsett()
    // Kontoen er byttet før abonnementet lagres: kallet sendes ikke (`AnnenKonto`).
    vi.mocked(o.server.lagre).mockRejectedValueOnce(new Error('Du er ikke lenger logget inn som den som gjorde valget, så det er ikke lagret.'))
    await expect(o.varsler.slaPa('bruker-1')).rejects.toThrow('ikke lenger logget inn')
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
    expect(o.eier()).toBeNull()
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
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
    expect(o.eier()).toBeNull()
  })

  it('står ikke på når nettleseren ikke tar vare på hvem det hører til', async () => {
    const o = oppsett()
    o.lager.set = () => o.lager
    await expect(o.varsler.slaPa('bruker-1')).rejects.toThrow('ikke lagrer valget')
    expect(o.abonnert.size).toBe(0)
    expect(o.hosServeren.size).toBe(0)
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
  })

  it('lager et nytt abonnement når serveren har byttet nøkkel', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1' })
    o.fra!.options.applicationServerKey = new Uint8Array([0, 0, 0]).buffer
    await o.varsler.slaPa('bruker-1')
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.lagret.map((a) => a.endepunkt)).toEqual([NYTT])
  })

  it('slår av: sletter på serveren, avslutter på enheten og glemmer eieren', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' } })
    expect(await o.varsler.slaAv('bruker-1')).toBe('av')
    expect(o.slettet).toEqual([A])
    expect(o.hosServeren.size).toBe(0)
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.eier()).toBeNull()
  })

  it('avslutter på enheten og glemmer eieren også når serveren ikke svarer', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1' })
    vi.mocked(o.server.slett).mockRejectedValueOnce(new Error('nettverk'))
    await expect(o.varsler.vedUtlogging('bruker-1')).rejects.toThrow('nettverk')
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.eier()).toBeNull()
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
  })

  it('logger ut på samme måte', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1' })
    await o.varsler.vedUtlogging('bruker-1')
    expect(o.slettet).toEqual([A])
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
  })
})

describe('serverregistreringen', () => {
  it('bruker aldri et abonnement på enheten som ikke hører til kontoen: det avsluttes, og et nytt lagres', async () => {
    for (const eier of ['bruker-1', null]) {
      // Bruker-1 sitt abonnement står igjen hos serveren (slettingen ved utloggingen nådde ikke frem).
      const o = oppsett({ tillatelse: 'granted', abonnement: A, eier, konto: 'bruker-2', rader: { [A]: 'bruker-1' } })
      expect(await o.varsler.slaPa('bruker-2')).toBe('pa')
      expect(o.fra!.unsubscribe).toHaveBeenCalled()
      // Det gamle endepunktet er aldri sendt for bruker-2.
      expect(vi.mocked(o.server.lagre).mock.calls.map(([a]) => a.endepunkt)).toEqual([NYTT])
      expect(Object.fromEntries(o.hosServeren)).toEqual({ [A]: 'bruker-1', [NYTT]: 'bruker-2' })
      expect(o.eier()).toBe('bruker-2')
    }
  })

  it('står på først når serveren har det for kontoen: et endepunkt som står på en annen, byttes én gang', async () => {
    // Push-tjenesten gir det samme endepunktet som står på bruker-1 hos serveren.
    const o = oppsett({ konto: 'bruker-2', endepunkter: [A], rader: { [A]: 'bruker-1' } })
    expect(await o.varsler.slaPa('bruker-2')).toBe('pa')
    expect(o.pushManager.subscribe).toHaveBeenCalledTimes(2)
    expect(Object.fromEntries(o.hosServeren)).toEqual({ [A]: 'bruker-1', [`${NYTT}-2`]: 'bruker-2' })
    expect([...o.abonnert].map((a) => a.endpoint)).toEqual([`${NYTT}-2`])
  })

  it('står av når endepunktet fortsatt står på en annen: ingenting på enheten, ingen eier', async () => {
    const o = oppsett({ konto: 'bruker-2', endepunkter: [A, A], rader: { [A]: 'bruker-1' } })
    await expect(o.varsler.slaPa('bruker-2')).rejects.toThrow('Varsler kan ikke slås på akkurat nå')
    expect(o.abonnert.size).toBe(0)
    expect(o.eier()).toBeNull()
    expect(Object.fromEntries(o.hosServeren)).toEqual({ [A]: 'bruker-1' })
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
  })

  it('ved innlogging: et abonnement som står på en annen hos serveren, avsluttes', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-2', konto: 'bruker-2', rader: { [A]: 'bruker-1' } })
    await o.varsler.synk('bruker-2')
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.eier()).toBeNull()
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
  })
})

describe('ved innlogging', () => {
  it('lagrer abonnementet på nytt for den det hører til', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1' })
    await o.varsler.synk('bruker-1')
    expect(o.lagret.map((x) => x.endepunkt)).toEqual([A])
    expect(o.fra!.unsubscribe).not.toHaveBeenCalled()
  })

  it('avslutter et abonnement som hører til en annen konto, uten å lagre det for den nye', async () => {
    for (const eier of ['bruker-1', null]) {
      const o = oppsett({ tillatelse: 'granted', abonnement: A, eier, konto: 'bruker-2' })
      await o.varsler.synk('bruker-2')
      expect(o.fra!.unsubscribe).toHaveBeenCalled()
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

describe('når nettleseren ikke avslutter abonnementet', () => {
  const eget = (o: Nettleseroppsett) => oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' }, ...o })

  it('avviser den, eller svarer den ikke innen fristen, er det ikke avsluttet: feilen kastes, og tjenestearbeideren avregistreres ikke', async () => {
    for (const avslutt of ['avvist', 'henger'] as const) {
      const o = eget({ avslutt, frist: 10 })
      await expect(o.varsler.slaAv('bruker-1')).rejects.toThrow(IKKE_AVSLUTTET)
      expect(o.fra!.unsubscribe).toHaveBeenCalled()
      expect(o.levert(A)).toBe(true)
      expect(o.eier()).toBe('bruker-1')
      expect(await o.varsler.tilstand('bruker-1')).toBe('pa')
      expect(Object.keys(o.registreringen)).not.toContain('unregister')
    }
  })

  it('svarer den «nei» uten at abonnementet står, er det avsluttet', async () => {
    const o = eget({ avslutt: 'usann' })
    o.fra!.unsubscribe.mockImplementationOnce(async () => {
      o.abonnert.clear()
      return false
    })
    expect(await o.varsler.slaAv('bruker-1')).toBe('av')
    expect(o.eier()).toBeNull()
  })

  it('står abonnementet, sier appen det: feilen vises, eieren står og bryteren står på; den neste prøver igjen', async () => {
    const o = eget({ avslutt: 'usann' })
    await expect(o.varsler.slaAv('bruker-1')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(o.levert(A)).toBe(true)
    expect(o.eier()).toBe('bruker-1')
    expect(await o.varsler.tilstand('bruker-1')).toBe('pa')
    // Raden hos serveren er slettet, så serveren sender ikke flere varsler til endepunktet.
    expect(o.hosServeren.size).toBe(0)
    // Bruker-2 logger inn: synkroniseringen og påslaget prøver å avslutte det, sier fra, og lagrer ingenting.
    o.okt.konto = 'bruker-2'
    await expect(o.varsler.synk('bruker-2')).rejects.toThrow(IKKE_AVSLUTTET)
    await expect(o.varsler.slaPa('bruker-2')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
    expect(o.lagret).toEqual([])
    // Nettleseren avslutter det neste gang: bruker-2 får sitt eget.
    o.atferd.avslutt = 'ok'
    await o.varsler.synk('bruker-2')
    expect(o.abonnert.size).toBe(0)
    expect(await o.varsler.slaPa('bruker-2')).toBe('pa')
    expect(Object.fromEntries(o.hosServeren)).toEqual({ [NYTT]: 'bruker-2' })
  })
})

describe('kontobytte mens noe pågår på enheten', () => {
  it('lar ikke en påslåing knytte abonnementet til den som var logget inn, når en annen har logget inn imens', async () => {
    const o = oppsett()
    let slipp: () => void = () => undefined
    vi.mocked(o.server.nokkel).mockImplementationOnce(() => new Promise((r) => (slipp = () => r('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'))))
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
    expect(o.eier()).toBeNull()
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
    // Bruker-2 slår på: abonnementet er hens.
    expect(await o.varsler.slaPa('bruker-2')).toBe('pa')
    expect(o.eier()).toBe('bruker-2')
  })

  it('lar ikke en sen avslåing eller utlogging treffe abonnementet til den som har logget inn etterpå', async () => {
    const p = port()
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', vent: p.vent })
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
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.slettet).toEqual([])
    expect(vi.mocked(o.server.slett).mock.calls.every(([, b]) => b === 'bruker-1')).toBe(true)
    // Bruker-2 sitt abonnement står, og er hens.
    expect(o.eier()).toBe('bruker-2')
    expect(await o.varsler.tilstand('bruker-2')).toBe('pa')
    expect(o.lagret.map((x) => x.endepunkt)).toEqual([NYTT])
    // En ny, sen avslåing eller utlogging fra bruker-1 rører det ikke.
    await expect(o.varsler.slaAv('bruker-1')).rejects.toBeInstanceOf(AnnenKonto)
    await o.varsler.vedUtlogging('bruker-1')
    expect(await o.varsler.tilstand('bruker-2')).toBe('pa')
    expect(o.eier()).toBe('bruker-2')
  })

  it('gjør én operasjon om gangen, i den rekkefølgen de ble satt i gang', async () => {
    const p = port()
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', vent: p.vent })
    const rekkefolge: string[] = []
    const av = o.varsler.slaAv('bruker-1').then(() => rekkefolge.push('av'))
    const pa = o.varsler.slaPa('bruker-1').then(() => rekkefolge.push('på'))
    p.apne()
    await Promise.all([av, pa])
    expect(rekkefolge).toEqual(['av', 'på'])
    expect(await o.varsler.tilstand('bruker-1')).toBe('pa')
  })
})

describe('to faner i den samme nettleseren', () => {
  /** Bruker-1 sitt abonnement, med slettingen hos serveren holdt til porten åpnes. */
  function medTregSletting(o: Nettleseroppsett = {}) {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' }, ...o })
    return { ...n, slipp: n.holdTilbake('slett'), en: n.fane(), to: n.fane() }
  }

  it('en eldre avslåing i fane 1 fjerner aldri eieren eller abonnementet bruker-2 slår på i fane 2', async () => {
    const n = medTregSletting()
    const av = n.en.slaAv('bruker-1')
    await vi.waitFor(() => expect(n.server.slett).toHaveBeenCalled())
    // Bruker-2 logger inn i fane 2 og slår på mens svaret på slettingen venter.
    n.okt.konto = 'bruker-2'
    const synk = n.to.synk('bruker-2')
    const pa = n.to.slaPa('bruker-2')
    n.slipp()
    expect(await av).toBe('av')
    await synk
    expect(await pa).toBe('pa')
    expect(n.eier()).toBe('bruker-2')
    expect([...n.abonnert].map((a) => a.endpoint)).toEqual([NYTT])
    expect(Object.fromEntries(n.hosServeren)).toEqual({ [NYTT]: 'bruker-2' })
    expect(await n.en.tilstand('bruker-2')).toBe('pa')
    expect(await n.to.tilstand('bruker-2')).toBe('pa')
  })

  it('også uten felles lås fjerner en eldre avslåing bare eieren den fant da den begynte', async () => {
    const n = medTregSletting({ laasPerFane: true })
    const av = n.en.slaAv('bruker-1')
    await vi.waitFor(() => expect(n.server.slett).toHaveBeenCalled())
    n.okt.konto = 'bruker-2'
    await n.to.synk('bruker-2')
    expect(await n.to.slaPa('bruker-2')).toBe('pa')
    n.slipp()
    await av
    // Den eldre avslåingen fant bruker-1 som eier; bruker-2 sin står.
    expect(n.eier()).toBe('bruker-2')
    expect(await n.to.tilstand('bruker-2')).toBe('pa')
  })

  it('utloggingen med en sletting som ikke er fremme før fristen: avsluttet på enheten med en gang, og bruker-2 slipper til', async () => {
    const n = medTregSletting()
    let ferdig = false
    const ut = n.en.vedUtlogging('bruker-1').then(() => (ferdig = true))
    await vi.waitFor(() => expect(n.abonnert.size).toBe(0))
    // Slettingen venter fortsatt: raden står hos serveren, men push-tjenesten leverer ikke til det gamle endepunktet.
    expect(n.server.slett).toHaveBeenCalledWith(A, 'bruker-1')
    expect(n.hosServeren.get(A)).toBe('bruker-1')
    expect(n.levert(A)).toBe(false)
    expect(n.eier()).toBeNull()
    // Fristen på tre sekunder er gått: utlogget, og bruker-2 logger inn i fane 2 og slår på mens slettingen venter.
    n.okt.konto = 'bruker-2'
    await n.to.synk('bruker-2')
    expect(await n.to.slaPa('bruker-2')).toBe('pa')
    expect(ferdig).toBe(false)
    expect(n.levert(NYTT)).toBe(true)
    // Slettingen kommer frem: bare raden til bruker-1 er borte.
    n.slipp()
    await ut
    expect(Object.fromEntries(n.hosServeren)).toEqual({ [NYTT]: 'bruker-2' })
    expect(n.eier()).toBe('bruker-2')
    expect(await n.en.tilstand('bruker-2')).toBe('pa')
  })

  it('utloggingen sender slettingen med en gang, mens kontoen er logget inn, også når en annen fane holder enheten', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const p = port()
    vi.mocked(n.server.nokkel).mockImplementationOnce(async () => {
      await p.vent()
      return NOKKEL
    })
    const pa = n.fane().slaPa('bruker-1')
    await vi.waitFor(() => expect(n.server.nokkel).toHaveBeenCalled())
    const ut = n.fane().vedUtlogging('bruker-1')
    await vi.waitFor(() => expect(n.slettet).toEqual([A]))
    expect(n.server.slett).toHaveBeenCalledWith(A, 'bruker-1')
    // Utlogget før den andre fanen slipper enheten: den lagrer ingenting, og ingenting står igjen.
    n.okt.konto = null
    p.apne()
    await expect(pa).rejects.toBeInstanceOf(AnnenKonto)
    await ut
    expect(n.hosServeren.size).toBe(0)
    expect(n.abonnert.size).toBe(0)
    expect(n.eier()).toBeNull()
  })

  it('en utlogging som kjører etter at utloggingen er ferdig, avslutter fortsatt abonnementet på enheten', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' } })
    n.okt.konto = null
    await n.fane().vedUtlogging('bruker-1')
    expect(n.fra!.unsubscribe).toHaveBeenCalled()
    // Uten innlogging sendes ingen sletting; push-tjenesten sier at endepunktet er borte ved neste varsel.
    expect(n.slettet).toEqual([])
    expect(n.eier()).toBeNull()
  })

  it('en endring i den ene fanen meldes til den andre', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1' })
    const en = n.fane()
    const to = n.fane()
    const meldt = vi.fn()
    en.lytt(meldt)
    await to.slaPa('bruker-1')
    expect(meldt).toHaveBeenCalled()
    expect(await en.tilstand('bruker-1')).toBe('pa')
  })
})

describe('utlogging mens nettleseren eller serveren ikke svarer', () => {
  /** Bruker-1 sitt abonnement i to faner. */
  const toFaner = (o: Nettleseroppsett = {}) => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' }, ...o })
    return { ...n, en: n.fane(), to: n.fane() }
  }
  const loggUt = (n: ReturnType<typeof toFaner>, fane = n.en) => fane.vedUtlogging('bruker-1')

  it('en synkronisering som henger på serveren i den andre fanen, holder ikke avslutningen, og bruker-2 slipper til innen fristen', async () => {
    const n = toFaner({ serverfrist: 50 })
    const slippLagringen = n.holdTilbake('lagre')
    const slippSlettingen = n.holdTilbake('slett')
    const synk = n.to.synk('bruker-1').catch((e: unknown) => e)
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    let ferdig = false
    const ut = loggUt(n).then(() => (ferdig = true))
    // Med en gang, mens fane 2 holder enheten: abonnementet er avsluttet.
    await vi.waitFor(() => expect(n.abonnert.size).toBe(0))
    expect(n.levert(A)).toBe(false)
    expect(n.hosServeren.get(A)).toBe('bruker-1')
    // Fristen på tre sekunder er gått: bruker-2 logger inn og slår på, uten å vente på kallene til bruker-1.
    n.byttKonto('bruker-2')
    expect(String(await synk)).toContain('svarte ikke')
    await n.to.synk('bruker-2')
    expect(await n.en.slaPa('bruker-2')).toBe('pa')
    expect(ferdig).toBe(false)
    // Kallene til bruker-1 kommer frem, slettingen først: lagringen etterpå gjelder et endepunkt som er avsluttet.
    slippSlettingen()
    await vi.waitFor(() => expect(n.hosServeren.has(A)).toBe(false))
    slippLagringen()
    await ut
    await vi.waitFor(() => expect(n.hosServeren.get(A)).toBe('bruker-1'))
    // Ingenting på enheten for bruker-1: push-tjenesten avviser endepunktet, og serveren sletter raden (`borte`).
    expect([...n.abonnert].map((a) => a.endpoint)).toEqual([NYTT])
    expect(n.levert(A)).toBe(false)
    expect(n.eier()).toBe('bruker-2')
    expect(await n.en.tilstand('bruker-2')).toBe('pa')
  })

  it('avslutter på enheten innen utloggingsfristen, også når den andre fanen holder enheten', async () => {
    const n = toFaner()
    n.holdTilbake('lagre')
    void n.to.synk('bruker-1').catch(() => undefined)
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    const start = Date.now()
    void loggUt(n).catch(() => undefined)
    await vi.waitFor(() => expect(n.abonnert.size).toBe(0), { timeout: 3000 })
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it('fjerner varslene som vises fra appen', async () => {
    const n = toFaner()
    n.visVarsel('OUSFAR')
    n.visVarsel('OUSFAR')
    await loggUt(n)
    expect(n.vist).toEqual([])
  })

  it('regner ikke en avlesning som feiler, som avsluttet: feilen kastes, og eieren står', async () => {
    const n = toFaner()
    n.fra!.unsubscribe.mockImplementationOnce(async () => {
      n.atferd.les = 'avvist'
      throw new DOMException('Avvist.', 'InvalidStateError')
    })
    await expect(n.en.slaAv('bruker-1')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(n.levert(A)).toBe(true)
    expect(n.eier()).toBe('bruker-1')
    n.atferd.les = 'ok'
    expect(await n.en.tilstand('bruker-1')).toBe('pa')
  })

  it('når ingenting lykkes: utloggingen sier fra, og innloggingssiden og den neste kontoen får vite det og kan avslutte det', async () => {
    const n = toFaner({ avslutt: 'usann' })
    vi.mocked(n.server.slett).mockRejectedValueOnce(new Error('nettverk'))
    await expect(loggUt(n)).rejects.toThrow(IKKE_AVSLUTTET)
    expect(n.levert(A)).toBe(true)
    expect(n.hosServeren.get(A)).toBe('bruker-1')
    n.byttKonto(null)
    expect(await n.en.uavklart(null)).toEqual({ endepunkt: A, utenStyring: false })
    // Bruker-2 logger inn: bryteren sier fra.
    n.byttKonto('bruker-2')
    await expect(n.to.synk('bruker-2')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(await n.to.uavklart('bruker-2')).toEqual({ endepunkt: A, utenStyring: false })
    await expect(n.to.ryddEnheten('bruker-2', A)).rejects.toThrow(IKKE_AVSLUTTET)
    // Nettleseren svarer igjen: «Slå av varslene i denne nettleseren» avslutter det, uten serveren.
    n.atferd.avslutt = 'ok'
    await n.to.ryddEnheten('bruker-2', A)
    expect(n.levert(A)).toBe(false)
    expect(await n.to.uavklart('bruker-2')).toBeNull()
    expect(await n.en.uavklart(null)).toBeNull()
    expect(vi.mocked(n.server.slett).mock.calls.every(([, b]) => b === 'bruker-1')).toBe(true)
  })

  it('sier ikke fra om abonnementet til den som er logget inn, eller når det ikke finnes; sier fra når nettleseren ikke svarer', async () => {
    const n = toFaner()
    expect(await n.en.uavklart('bruker-1')).toBeNull()
    expect(await n.en.uavklart('bruker-2')).toEqual({ endepunkt: A, utenStyring: false })
    n.atferd.les = 'avvist'
    expect(await n.en.uavklart('bruker-1')).toEqual({ endepunkt: null, utenStyring: false })
    n.atferd.les = 'ok'
    await n.en.slaAv('bruker-1')
    expect(await n.en.uavklart(null)).toBeNull()
  })
})

describe('en gammel opprydding rører aldri den nye kontoens abonnement', () => {
  /** Bruker-1 sitt abonnement står igjen (nettleseren avsluttet det ikke), og ingen er logget inn. */
  function igjen() {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: null, rader: { [A]: 'bruker-1' } })
    return { ...n, en: n.fane(), to: n.fane() }
  }

  it('«Slå av varslene» fra innloggingssiden, satt i kø bak påslaget til bruker-2, avslutter ikke det', async () => {
    for (const fra of [null, 'bruker-1'] as const) {
      const n = igjen()
      n.byttKonto('bruker-2')
      const p = port()
      vi.mocked(n.server.nokkel).mockImplementationOnce(async () => {
        await p.vent()
        return NOKKEL
      })
      const pa = n.to.slaPa('bruker-2')
      await vi.waitFor(() => expect(n.server.nokkel).toHaveBeenCalled())
      // Merknaden ble vist før bruker-2 logget inn; knappen trykkes mens påslaget pågår.
      const rydd = n.en.ryddEnheten(fra, A)
      p.apne()
      expect(await pa).toBe('pa')
      await rydd
      expect([...n.abonnert].map((a) => a.endpoint)).toEqual([NYTT])
      expect(n.hosServeren.get(NYTT)).toBe('bruker-2')
      expect(n.eier()).toBe('bruker-2')
      expect(await n.en.tilstand('bruker-2')).toBe('pa')
    }
  })

  it('rydder bare det abonnementet merknaden viste', async () => {
    const n = igjen()
    expect(await n.en.uavklart(null)).toEqual({ endepunkt: A, utenStyring: false })
    await n.en.ryddEnheten(null, 'https://fcm.googleapis.com/fcm/send/et-annet')
    expect(n.levert(A)).toBe(true)
    await n.en.ryddEnheten(null, A)
    expect(n.levert(A)).toBe(false)
  })

  it('«Slå av varslene» fra en innloggingsside som står igjen, rører ikke abonnementet etter at kontoen har logget inn igjen', async () => {
    const n = igjen()
    expect(await n.en.uavklart(null)).toEqual({ endepunkt: A, utenStyring: false })
    // Bruker-1 logger inn i fane 2; nå er abonnementet hens eget.
    n.byttKonto('bruker-1')
    expect(await n.to.uavklart('bruker-1')).toBeNull()
    await n.en.ryddEnheten(null, A)
    expect(n.levert(A)).toBe(true)
    expect(await n.to.tilstand('bruker-1')).toBe('pa')
  })

  it('eieren for et annet endepunkt er ubekreftet: abonnementet står av til serveren har bekreftet det for kontoen, og avsluttes når det står på en annen', async () => {
    for (const [paServeren, beholdes] of [
      ['bruker-1', true],
      ['bruker-2', false],
    ] as const) {
      const n = igjen()
      n.byttKonto('bruker-1')
      n.hosServeren.set(A, paServeren)
      // Abonnementet er byttet uten at eieren med endepunktet ble ført inn (som fra en fane med den forrige versjonen).
      n.lager.set(EIERNOKKEL, JSON.stringify({ konto: 'bruker-1', endepunkt: 'https://fcm.googleapis.com/fcm/send/gammelt', kl: 0 }))
      expect(await n.en.tilstand('bruker-1')).toBe('av')
      expect(await n.en.uavklart('bruker-1')).toBeNull()
      expect(await n.en.uavklart('bruker-2')).toEqual({ endepunkt: A, utenStyring: false })
      await n.en.synk('bruker-1')
      expect(n.levert(A)).toBe(beholdes)
      expect(n.eierAvEndepunkt()).toBe(beholdes ? A : null)
      expect(await n.en.tilstand('bruker-1')).toBe(beholdes ? 'pa' : 'av')
      expect(n.hosServeren.get(A)).toBe(paServeren)
    }
  })

  it('en utlogging som avslutter sent, glemmer ikke eieren av abonnementet den samme kontoen slår på etter ny innlogging', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const en = n.fane()
    const to = n.fane()
    const p = port()
    n.fra!.unsubscribe.mockImplementationOnce(async () => {
      await p.vent()
      n.abonnert.delete(n.fra!)
      return true
    })
    const ut = en.vedUtlogging('bruker-1').catch((e: unknown) => e)
    await vi.waitFor(() => expect(n.fra!.unsubscribe).toHaveBeenCalled())
    // Utlogget etter fristen; bruker-1 logger inn igjen og slår på i fane 2 mens avslutningen fortsatt venter.
    n.byttKonto(null)
    n.byttKonto('bruker-1')
    n.abonnert.delete(n.fra!)
    expect(await to.slaPa('bruker-1')).toBe('pa')
    p.apne()
    await ut
    expect([...n.abonnert].map((a) => a.endpoint)).toEqual([NYTT])
    expect(n.eier()).toBe('bruker-1')
    expect(n.eierAvEndepunkt()).toBe(NYTT)
    expect(await to.tilstand('bruker-1')).toBe('pa')
    expect(n.hosServeren.get(NYTT)).toBe('bruker-1')
  })

  it('utloggingen avslutter et påslag som begynte før den, men aldri et som begynte etter', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1' })
    const en = n.fane()
    const to = n.fane()
    // Fane 2 holder enheten (påslaget venter på nøkkelen) idet bruker-1 logger ut i fane 1.
    const p = port()
    vi.mocked(n.server.nokkel).mockImplementationOnce(async () => {
      await p.vent()
      return NOKKEL
    })
    const forste = to.slaPa('bruker-1')
    await vi.waitFor(() => expect(n.server.nokkel).toHaveBeenCalled())
    const ut = en.vedUtlogging('bruker-1')
    await pause(10)
    p.apne()
    expect(await forste).toBe('pa')
    await ut
    expect(n.abonnert.size).toBe(0)
    expect(n.hosServeren.size).toBe(0)
    // En utlogging i fane 3 som begynner, men leser innloggingen sent: bruker-1 har
    // logget inn igjen og slått på imens. Det påslaget røres ikke.
    const q = port()
    const tre = n.fane(async () => {
      await q.vent()
      return n.okt.konto
    })
    const gammel = tre.vedUtlogging('bruker-1')
    await pause(5)
    expect(await to.slaPa('bruker-1')).toBe('pa')
    q.apne()
    await gammel
    expect(n.abonnert.size).toBe(1)
    expect([...n.hosServeren.values()]).toEqual(['bruker-1'])
    expect(await to.tilstand('bruker-1')).toBe('pa')
  })
})

describe('låsen holdes aldri lenger enn fristen', () => {
  it('tillatelsesdialogen i en fane holder ikke enheten: den neste kontoen synkroniserer og slår på imens', async () => {
    const n = falskNettleser({ tillatelse: 'default', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const p = port()
    n.Notification.requestPermission.mockImplementationOnce(async () => {
      await p.vent()
      return (n.Notification.permission = 'granted')
    })
    const en = n.fane()
    const to = n.fane()
    const dialog = en.slaPa('bruker-1')
    await vi.waitFor(() => expect(n.Notification.requestPermission).toHaveBeenCalled())
    // Brukeren lar dialogen stå; en annen konto logger inn og svarer ja i sin egen dialog.
    n.byttKonto('bruker-2')
    n.Notification.permission = 'granted'
    await to.synk('bruker-2')
    expect(await to.slaPa('bruker-2')).toBe('pa')
    // Dialogen i fane 1 lukkes: påslaget gjelder ikke den som er logget inn nå, og endrer ingenting.
    p.apne()
    await expect(dialog).rejects.toBeInstanceOf(AnnenKonto)
    expect(n.eier()).toBe('bruker-2')
    expect(await to.tilstand('bruker-2')).toBe('pa')
  })

  it('en innlogging som ikke svarer, holder enheten høyst fristen', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, frist: 30 })
    const en = n.fane(() => new Promise(() => undefined))
    const to = n.fane()
    const synk = en.synk('bruker-1')
    const fra = Date.now()
    // Fane 2 kommer til etter fristen og slår av.
    expect(await to.slaAv('bruker-1')).toBe('av')
    expect(Date.now() - fra).toBeLessThan(1000)
    await expect(synk).rejects.toThrow('svarte ikke')
    expect(n.levert(A)).toBe(false)
  })

  it('en operasjon som går over operasjonsfristen, slipper enheten og endrer ingenting etterpå', async () => {
    for (const neste of ['bruker-2', 'bruker-1']) {
      const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1', operasjonsfrist: 50 })
      const en = n.fane()
      const to = n.fane()
      const p = port()
      // Abonnementet kommer fra push-tjenesten først etter fristen, og er da det som står (ett per registrering).
      const ekte = n.pushManager.subscribe.getMockImplementation()!
      n.pushManager.subscribe.mockImplementationOnce(async (valg) => {
        await p.vent()
        return ekte(valg)
      })
      const pa = en.slaPa('bruker-1')
      await expect(pa).rejects.toThrow('ble stoppet')
      // Enheten er sluppet: en annen konto, eller den samme, slår på.
      n.byttKonto(neste)
      expect(await to.slaPa(neste)).toBe('pa')
      // Det sene svaret gir den gamle operasjonen det samme abonnementet; den lagrer, avslutter og fører inn ingenting.
      p.apne()
      await pause(20)
      expect(n.lagret.map((a) => a.endepunkt), neste).toEqual([NYTT])
      expect(Object.fromEntries(n.hosServeren)).toEqual({ [NYTT]: neste })
      expect(n.levert(NYTT)).toBe(true)
      expect(n.eier()).toBe(neste)
      expect(await to.tilstand(neste)).toBe('pa')
    }
  })

  it('en lagring som avvises etter fristen, avslutter ikke abonnementet en ny operasjon for samme konto har tatt i bruk', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, operasjonsfrist: 50 })
    const en = n.fane()
    const to = n.fane()
    const p = port()
    vi.mocked(n.server.lagre).mockImplementationOnce(async () => {
      await p.vent()
      throw new Error('nettverksfeil')
    })
    await expect(en.slaPa('bruker-1')).rejects.toThrow('ble stoppet')
    // Fane 2 bruker det samme abonnementet, og lykkes.
    expect(await to.slaPa('bruker-1')).toBe('pa')
    p.apne()
    await pause(20)
    expect(n.levert(A)).toBe(true)
    expect([n.eier(), n.eierAvEndepunkt()]).toEqual(['bruker-1', A])
    expect(Object.fromEntries(n.hosServeren)).toEqual({ [A]: 'bruker-1' })
    expect(await to.tilstand('bruker-1')).toBe('pa')
  })

  it('en innlogging som leses sent til slutt, fører ikke inn eieren etter at operasjonen er stoppet', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1', operasjonsfrist: 50 })
    const p = port()
    let kall = 0
    // Den tredje avlesningen (etter lagringen) svarer først når porten åpnes.
    const en = n.fane(async () => {
      if (++kall === 3) await p.vent()
      return n.okt.konto
    })
    const to = n.fane()
    await expect(en.slaPa('bruker-1')).rejects.toThrow('ble stoppet')
    // Abonnementet fra fane 1 har ingen eier; fane 2 avslutter det og slår på sitt eget.
    expect(await to.slaPa('bruker-1')).toBe('pa')
    const eget = n.eierAvEndepunkt()
    expect(eget).not.toBeNull()
    p.apne()
    await pause(20)
    expect(n.eierAvEndepunkt()).toBe(eget)
    expect(n.levert(eget!)).toBe(true)
    expect(await to.tilstand('bruker-1')).toBe('pa')
  })
})

describe('oppdateringen fra en versjon før runde 8, med eieren som bare kontoen', () => {
  it('beholder abonnementet til en vanlig bruker: synkroniseringen får det bekreftet hos serveren og fører inn endepunktet', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const en = n.fane()
    // Ubekreftet til serveren har svart.
    expect(await en.tilstand('bruker-1')).toBe('av')
    expect(await en.uavklart('bruker-1')).toBeNull()
    await en.synk('bruker-1')
    expect(n.levert(A)).toBe(true)
    expect([n.eier(), n.eierAvEndepunkt(), n.tidligereEier()]).toEqual(['bruker-1', A, 'bruker-1'])
    expect(n.lagret.map((a) => a.endepunkt)).toEqual([A])
    expect(await en.tilstand('bruker-1')).toBe('pa')
  })

  it('avslutter det når serveren har det på en annen konto, eller eieren er en annen', async () => {
    for (const [tidligereEier, rader] of [
      ['bruker-1', { [A]: 'bruker-2' }],
      ['bruker-2', { [A]: 'bruker-2' }],
    ] as const) {
      const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier, konto: 'bruker-1', rader })
      await n.fane().synk('bruker-1')
      expect(n.levert(A)).toBe(false)
      expect([n.eier(), n.tidligereEier()]).toEqual([null, null])
      expect(n.hosServeren.get(A)).toBe('bruker-2')
    }
  })

  it('beholder det og eieren når serveren ikke svarer, og prøver igjen neste gang', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const en = n.fane()
    vi.mocked(n.server.lagre).mockRejectedValueOnce(new Error('nettverksfeil'))
    await expect(en.synk('bruker-1')).rejects.toThrow('nettverksfeil')
    expect(n.levert(A)).toBe(true)
    expect([n.eier(), n.tidligereEier()]).toEqual([null, 'bruker-1'])
    expect(await en.tilstand('bruker-1')).toBe('av')
    expect(await en.uavklart('bruker-1')).toBeNull()
    await en.synk('bruker-1')
    expect(n.eierAvEndepunkt()).toBe(A)
    expect(await en.tilstand('bruker-1')).toBe('pa')
  })

  it('skriver eieren også slik en fane med den forrige versjonen leser den, og fjerner den der når abonnementet avsluttes', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1' })
    const en = n.fane()
    expect(await en.slaPa('bruker-1')).toBe('pa')
    expect(n.tidligereEier()).toBe('bruker-1')
    expect(await en.slaAv('bruker-1')).toBe('av')
    expect(n.tidligereEier()).toBeNull()
  })

  it('en fane med den forrige versjonen som avslutter abonnementet, får de nye fanene til å lese enheten på nytt', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const en = n.fane()
    const endret = vi.fn()
    en.lytt(endret)
    // Den gamle fanen slår av: avslutter abonnementet og fjerner sin nøkkel.
    n.abonnert.clear()
    n.gammelFaneSkriver(TIDLIGERE_EIERNOKKEL, null)
    expect(endret).toHaveBeenCalled()
    expect(await en.tilstand('bruker-1')).toBe('av')
    await en.synk('bruker-1')
    expect([n.eier(), n.tidligereEier()]).toEqual([null, null])
  })

  it('en fane med den forrige versjonen som har slått på (bare den gamle nøkkelen), regnes som kontoens etter bekreftelse hos serveren', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1' })
    const en = n.fane()
    // Den gamle fanen abonnerer og lagrer selv, og skriver bare kontoen.
    await n.register()
    const a = await n.pushManager.subscribe()
    n.hosServeren.set(a.endpoint, 'bruker-1')
    n.gammelFaneSkriver(TIDLIGERE_EIERNOKKEL, 'bruker-1')
    await en.synk('bruker-1')
    expect(n.levert(a.endpoint)).toBe(true)
    expect(n.eierAvEndepunkt()).toBe(a.endpoint)
  })
})

describe('en fane med versjonen fra main samtidig med nye faner (hjelp/framain/enhet.ts)', () => {
  /** Etter oppdateringen: abonnementet A er ført over for bruker-1 med begge nøklene, og en fane med versjonen fra main står åpen. */
  async function overfort(valg: Nettleseroppsett = {}) {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, ...valg })
    const ny = n.fane()
    await ny.synk('bruker-1')
    expect(n.eierAvEndepunkt()).toBe(A)
    return { ...n, ny, gammel: n.gammelFane() }
  }
  /** Venter til de nye fanene er ferdige med det de gjør etter en endring i den gamle. */
  const rolig = async (ny: { tilstand: (b: string) => Promise<unknown> }) => {
    await pause(5)
    await ny.tilstand('bruker-1')
  }

  it('den gamle slår av og på igjen uten synkronisering imellom: det nye abonnementet, raden og bryteren står', async () => {
    const n = await overfort({ endepunkter: ['https://fcm.googleapis.com/fcm/send/e2'] })
    const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
    await n.gammel.slaAv()
    expect(await n.gammel.slaPa('bruker-1')).toBe('pa')
    await vi.waitFor(() => expect(n.eierAvEndepunkt()).toBe(E2))
    expect(n.levert(E2)).toBe(true)
    expect(n.hosServeren.get(E2)).toBe('bruker-1')
    expect(await n.ny.tilstand('bruker-1')).toBe('pa')
    // Neste innlogging eller lasting beholder det også.
    await n.ny.synk('bruker-1')
    expect(n.levert(E2)).toBe(true)
    expect(n.hosServeren.get(E2)).toBe('bruker-1')
  })

  it('den gamle slår på mens den nye har ryddet etter avslaget: det samme, uansett rekkefølge', async () => {
    const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
    const n = await overfort({ endepunkter: [E2] })
    await n.gammel.slaAv()
    await rolig(n.ny)
    expect([n.eier(), n.tidligereEier()]).toEqual([null, null])
    expect(await n.gammel.slaPa('bruker-1')).toBe('pa')
    await vi.waitFor(() => expect(n.eierAvEndepunkt()).toBe(E2))
    expect(await n.ny.tilstand('bruker-1')).toBe('pa')
  })

  it('et påslag i den gamle som ikke har skrevet eieren ennå, avsluttes ikke av en ny fane som rydder imens', async () => {
    const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
    const n = await overfort({ endepunkter: [E2] })
    await n.gammel.slaAv()
    // Lagringen i den gamle holdes: abonnementet står, uten eier.
    const slipp = n.holdTilbake('lagre')
    const pa = n.gammel.slaPa('bruker-1')
    await vi.waitFor(() => expect(n.levert(E2)).toBe(true))
    n.gammelFaneSkriver(EIERNOKKEL, null)
    await rolig(n.ny)
    expect(n.levert(E2)).toBe(true)
    slipp()
    expect(await pa).toBe('pa')
    await vi.waitFor(() => expect(n.eierAvEndepunkt()).toBe(E2))
    expect(await n.ny.tilstand('bruker-1')).toBe('pa')
  })

  it('en gammel fane som slår på etter et kontobytte, tar ikke abonnementet fra kontoen som er logget inn: det står og er bekreftet for den', async () => {
    const n = await overfort()
    // Bruker-1 logger ut i en ny fane; bruker-2 logger inn og slår på.
    await n.ny.vedUtlogging('bruker-1')
    n.byttKonto('bruker-2')
    expect(await n.ny.slaPa('bruker-2')).toBe('pa')
    const nytt = n.eierAvEndepunkt()!
    // Den gamle fanen tror fortsatt at bruker-1 er logget inn, og slår på (med innloggingen til bruker-2, som main gjorde).
    await n.gammel.slaPa('bruker-1')
    expect(n.tidligereEier()).toBe('bruker-1')
    // De nye fanene gir det tilbake til bruker-2, som det var bekreftet for.
    await vi.waitFor(() => expect(n.tidligereEier()).toBe('bruker-2'))
    expect(n.levert(nytt)).toBe(true)
    expect(n.eierAvEndepunkt()).toBe(nytt)
    expect(await n.ny.tilstand('bruker-2')).toBe('pa')
    expect(n.hosServeren.get(nytt)).toBe('bruker-2')
    expect([...n.hosServeren.entries()].filter(([, b]) => b === 'bruker-1')).toEqual([])
  })

  it('en gammel fane som lager et nytt abonnement etter et kontobytte, for kontoen som ikke er logget inn: den nye fanen avslutter det', async () => {
    const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
    const n = await overfort({ endepunkter: [E2] })
    await n.ny.vedUtlogging('bruker-1')
    n.byttKonto('bruker-2')
    await n.gammel.slaPa('bruker-1')
    await vi.waitFor(() => expect(n.levert(E2)).toBe(false))
    expect(await n.ny.tilstand('bruker-2')).toBe('av')
    expect([...n.hosServeren.entries()].filter(([, b]) => b === 'bruker-1')).toEqual([])
  })

  it('en gammel fane som slår av etter et kontobytte, kan avslutte den nye kontoens abonnement; de nye fanene viser av, og ingen annen konto får varsler', async () => {
    const n = await overfort()
    await n.ny.vedUtlogging('bruker-1')
    n.byttKonto('bruker-2')
    expect(await n.ny.slaPa('bruker-2')).toBe('pa')
    const nytt = n.eierAvEndepunkt()!
    await n.gammel.slaAv()
    expect(n.levert(nytt)).toBe(false)
    await rolig(n.ny)
    expect(await n.ny.tilstand('bruker-2')).toBe('av')
    expect([n.eier(), n.tidligereEier()]).toEqual([null, null])
    expect(n.hosServeren.has(nytt)).toBe(false)
  })
})

describe('en sen opprydding eller bekreftelse skriver aldri over en nyere eier', () => {
  const E1 = 'https://fcm.googleapis.com/fcm/send/e1'
  const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
  const E3 = 'https://fcm.googleapis.com/fcm/send/e3'

  it('utloggingen uten lås som leser abonnementet sent, etter fristen, glemmer ikke eieren den neste kontoen har ført inn imens', async () => {
    // En fane med den forrige versjonen har byttet E1 med E2; den nye nøkkelen sier fortsatt E1.
    const n = falskNettleser({ tillatelse: 'granted', abonnement: E2, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [E2]: 'bruker-1' }, endepunkter: [E3], frist: 2000, operasjonsfrist: 100 })
    n.lager.set(EIERNOKKEL, JSON.stringify({ konto: 'bruker-1', endepunkt: E1, kl: 0 }))
    const en = n.fane()
    const to = n.fane()
    // Avlesningen etter at E2 er avsluttet i utloggingen, holdes.
    const avlesning = n.holdAvlesning(() => !n.levert(E2))
    const ut = en.vedUtlogging('bruker-1').catch(() => undefined)
    await vi.waitFor(() => expect(avlesning.holdt()).toBe(true))
    expect(n.levert(E2)).toBe(false)
    // Utloggingen går videre etter fristen; bruker-2 logger inn i fane 2 og slår på.
    n.byttKonto('bruker-2')
    expect(await to.slaPa('bruker-2')).toBe('pa')
    expect([n.eierAvEndepunkt(), n.tidligereEier()]).toEqual([E3, 'bruker-2'])
    avlesning.slipp()
    await ut
    expect([n.eierAvEndepunkt(), n.tidligereEier()]).toEqual([E3, 'bruker-2'])
    expect(n.levert(E3)).toBe(true)
    expect(n.hosServeren.get(E3)).toBe('bruker-2')
    expect(await to.tilstand('bruker-2')).toBe('pa')
  })

  it('en bekreftelse hos serveren mens en gammel fane slår av og på, fører ikke inn det gamle endepunktet, og raden for det slettes', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, endepunkter: [E2] })
    const ny = n.fane()
    const gammel = n.gammelFane()
    const slipp = n.holdTilbake('lagre')
    const synk = ny.synk('bruker-1')
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    // Av og på i den gamle mens serveren svarer: den gamle nøkkelen står med den samme kontoen til slutt.
    await gammel.slaAv()
    expect(await gammel.slaPa('bruker-1')).toBe('pa')
    expect(n.tidligereEier()).toBe('bruker-1')
    slipp()
    await synk
    expect(n.eierAvEndepunkt()).not.toBe(A)
    await vi.waitFor(() => expect(n.eierAvEndepunkt()).toBe(E2))
    expect(n.hosServeren.has(A)).toBe(false)
    expect(n.hosServeren.get(E2)).toBe('bruker-1')
    expect(await ny.tilstand('bruker-1')).toBe('pa')
  })

  it('et påslag der en gammel fane byttet abonnementet mens det ble lagret: det nye beholdes og bekreftes, og raden for det første slettes', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1', endepunkter: [E1, E2] })
    const ny = n.fane()
    const gammel = n.gammelFane()
    const slipp = n.holdTilbake('lagre')
    const pa = ny.slaPa('bruker-1')
    await vi.waitFor(() => expect(n.levert(E1)).toBe(true))
    await gammel.slaAv()
    expect(await gammel.slaPa('bruker-1')).toBe('pa')
    slipp()
    await pa
    await vi.waitFor(() => expect(n.eierAvEndepunkt()).toBe(E2))
    expect(n.hosServeren.has(E1)).toBe(false)
    expect(n.levert(E2)).toBe(true)
    expect(await ny.tilstand('bruker-1')).toBe('pa')
  })
})

describe('en avlesning som feiler etter lagringen, regnes ikke som at abonnementet er byttet', () => {
  const E1 = 'https://fcm.googleapis.com/fcm/send/e1'
  /** Lagringen hos serveren lykkes, og avlesningene etter den svarer `art` til testen slipper dem. */
  const feilerEtterLagring = (n: ReturnType<typeof falskNettleser>, art: 'avvist' | 'henger') => {
    const ekte = vi.mocked(n.server.lagre).getMockImplementation()!
    vi.mocked(n.server.lagre).mockImplementationOnce(async (a, b) => {
      await ekte(a, b)
      n.atferd.les = art
    })
  }
  /** Når nettleseren svarer igjen: abonnementet står, raden og eieren gjelder det, bryteren står på, og varsler kommer frem. */
  const virker = async (n: ReturnType<typeof falskNettleser>, fane: { tilstand: (b: string) => Promise<unknown> }, endepunkt: string) => {
    n.atferd.les = 'ok'
    expect(n.levert(endepunkt)).toBe(true)
    expect(n.hosServeren.get(endepunkt)).toBe('bruker-1')
    expect([n.eierAvEndepunkt(), n.tidligereEier()]).toEqual([endepunkt, 'bruker-1'])
    expect(await fane.tilstand('bruker-1')).toBe('pa')
    expect(n.slettet).toEqual([])
  }

  it('en gammel fane som slår av og på mens avlesningen feiler: eieren føres ikke inn for det gamle endepunktet', async () => {
    const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, endepunkter: [E2], frist: 50 })
    const ny = n.fane()
    const gammel = n.gammelFane()
    const slipp = n.holdTilbake('lagre')
    const synk = ny.synk('bruker-1').catch(() => undefined)
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    // Den gamle nøkkelen står med den samme kontoen til slutt.
    await gammel.slaAv()
    expect(await gammel.slaPa('bruker-1')).toBe('pa')
    n.atferd.les = 'avvist'
    slipp()
    await synk
    expect(n.eierAvEndepunkt()).not.toBe(A)
    n.atferd.les = 'ok'
    await ny.synk('bruker-1')
    expect([n.eierAvEndepunkt(), n.tidligereEier()]).toEqual([E2, 'bruker-1'])
    expect(await ny.tilstand('bruker-1')).toBe('pa')
  })

  for (const art of ['avvist', 'henger'] as const) {
    it(`ved oppdateringen fra den gamle eieren (${art}): abonnementet bekreftes og raden står`, async () => {
      const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, frist: 50 })
      const ny = n.fane()
      feilerEtterLagring(n, art)
      await ny.synk('bruker-1').catch(() => undefined)
      await virker(n, ny, A)
    })

    it(`ved påslag (${art}): det nye abonnementet bekreftes og raden står`, async () => {
      const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1', endepunkter: [E1], frist: 50 })
      const ny = n.fane()
      feilerEtterLagring(n, art)
      await ny.slaPa('bruker-1').catch(() => undefined)
      await virker(n, ny, E1)
    })

    it(`ved påslag med et abonnement som alt er bekreftet (${art}): raden står`, async () => {
      const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, frist: 50 })
      const ny = n.fane()
      feilerEtterLagring(n, art)
      await ny.slaPa('bruker-1').catch(() => undefined)
      await virker(n, ny, A)
    })
  }
})

describe('utloggingen uten lås avslutter aldri et påslag fra en nyere innlogging', () => {
  const E2 = 'https://fcm.googleapis.com/fcm/send/e2'
  for (const [navn, neste] of [
    ['en annen konto', 'bruker-2'],
    ['den samme kontoen logget inn på nytt', 'bruker-1'],
  ] as const) {
    it(`${navn}: avlesningen i utloggingen svarer sent, med abonnementet påslaget har laget, før det er bekreftet`, async () => {
      const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-1', endepunkter: [E2], frist: 2000 })
      // Tjenestearbeideren er registrert fra før (varslene har vært på), uten abonnement nå.
      await n.register()
      const en = n.fane()
      const to = n.fane()
      // Fane 1 begynner utloggingen og har lest innloggingen; avlesningen av abonnementet holdes.
      const avlesning = n.holdAvlesning()
      const ut = en.vedUtlogging('bruker-1').catch(() => undefined)
      await vi.waitFor(() => expect(avlesning.holdt()).toBe(true))
      // En ny innlogging i fane 2 slår på; lagringen hos serveren holdes, så eieren er ikke ført inn.
      if (neste === 'bruker-1') n.loggInnIgjen()
      else n.byttKonto(neste)
      const slipp = n.holdTilbake('lagre')
      const pa = to.slaPa(neste)
      await vi.waitFor(() => expect(n.levert(E2)).toBe(true))
      expect(n.eierAvEndepunkt()).toBeNull()
      avlesning.slipp()
      await pause(10)
      expect(n.levert(E2)).toBe(true)
      slipp()
      expect(await pa).toBe('pa')
      await ut
      expect(n.levert(E2)).toBe(true)
      expect(n.hosServeren.get(E2)).toBe(neste)
      expect([n.eierAvEndepunkt(), n.tidligereEier()]).toEqual([E2, neste])
      expect(await to.tilstand(neste)).toBe('pa')
    })
  }

  it('den samme innloggingen: utloggingen avslutter fortsatt abonnementet den leste, med en gang og uten lås', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const en = n.fane()
    const to = n.fane()
    // Fane 2 holder enheten; utloggingen i fane 1 avslutter likevel med en gang.
    const slipp = n.holdTilbake('lagre')
    const synk = to.synk('bruker-1')
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    const ut = en.vedUtlogging('bruker-1')
    await vi.waitFor(() => expect(n.levert(A)).toBe(false))
    slipp()
    await synk.catch(() => undefined)
    await ut
    expect(n.hosServeren.has(A)).toBe(false)
  })
})

describe('avklaringen når en annen fane endrer eieren', () => {
  it('en fane som ennå ikke har fått med seg en ny innlogging, avslutter ikke den nye kontoens bekreftede abonnement', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-2' })
    // Fanen leser fortsatt den forrige innloggingen.
    n.fane(async () => 'bruker-1')
    const ny = n.fane()
    expect(await ny.slaPa('bruker-2')).toBe('pa')
    await pause(5)
    await ny.tilstand('bruker-2')
    expect(n.levert(n.eierAvEndepunkt()!)).toBe(true)
    expect(await ny.tilstand('bruker-2')).toBe('pa')
  })

  it('en fane der tillatelsesdialogen ennå står åpen, avslutter ikke den nye kontoens abonnement når eieren endres', async () => {
    const n = falskNettleser({ tillatelse: 'granted', konto: 'bruker-2' })
    n.fane()
    const ny = n.fane()
    expect(await ny.slaPa('bruker-2')).toBe('pa')
    // Den andre fanen ser fortsatt «ikke avgjort» mens dialogen der står åpen.
    n.Notification.permission = 'default'
    await pause(20)
    n.Notification.permission = 'granted'
    expect(n.levert(n.eierAvEndepunkt()!)).toBe(true)
    expect(await ny.tilstand('bruker-2')).toBe('pa')
  })
})

describe('en nettleser som ikke kan styre varslene (uten lås eller lager), med et abonnement fra før', () => {
  for (const [navn, valg] of [
    ['uten lås', { utenLaas: true }],
    ['uten lager', { utenLager: true }],
  ] as const) {
    it(`${navn}: står som ikke støttet, men abonnementet sies fra om og kan avsluttes; synkroniseringen og utloggingen avslutter det`, async () => {
      const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, ...valg })
      const en = n.fane()
      expect(await en.tilstand('bruker-1')).toBe('ustottet')
      expect(await en.uavklart('bruker-1')).toEqual({ endepunkt: A, utenStyring: true })
      expect(await en.uavklart(null)).toEqual({ endepunkt: A, utenStyring: true })
      await en.ryddEnheten('bruker-1', A)
      expect(n.levert(A)).toBe(false)

      const m = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, ...valg })
      await m.fane().synk('bruker-1')
      expect(m.levert(A)).toBe(false)
      await vi.waitFor(() => expect(m.hosServeren.has(A)).toBe(false))

      const u = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' }, ...valg })
      await u.fane().vedUtlogging('bruker-1')
      expect(u.levert(A)).toBe(false)
      expect(u.hosServeren.has(A)).toBe(false)
    })
  }

  it('en avlesning som ikke svarer, regnes ikke som at det ikke finnes noe', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, konto: 'bruker-1', utenLaas: true, les: 'henger', frist: 20 })
    expect(await n.fane().uavklart('bruker-1')).toEqual({ endepunkt: null, utenStyring: true })
  })
})

describe('samme konto i to faner', () => {
  it('en avslutning nettleseren blir ferdig med etter fristen: neste avslag glemmer eieren, og den andre fanen ser av', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' }, frist: 20 })
    const p = port()
    n.fra!.unsubscribe.mockImplementationOnce(async () => {
      await p.vent()
      n.abonnert.delete(n.fra!)
      return true
    })
    const en = n.fane()
    const to = n.fane()
    const endret = vi.fn()
    to.lytt(endret)
    await expect(en.slaAv('bruker-1')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(n.eier()).toBe('bruker-1')
    p.apne()
    await vi.waitFor(() => expect(n.levert(A)).toBe(false))
    endret.mockClear()
    expect(await en.slaAv('bruker-1')).toBe('av')
    expect(n.eier()).toBeNull()
    expect(endret).toHaveBeenCalled()
    expect(await to.tilstand('bruker-1')).toBe('av')
  })

  it('en avslåing som venter på serveren, viser det som står når den andre fanen har slått på imens', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const slipp = n.holdTilbake('slett')
    const en = n.fane()
    const to = n.fane()
    const av = en.slaAv('bruker-1')
    await vi.waitFor(() => expect(n.abonnert.size).toBe(0))
    expect(await to.tilstand('bruker-1')).toBe('av')
    expect(await to.slaPa('bruker-1')).toBe('pa')
    slipp()
    expect(await av).toBe('pa')
    expect(await en.tilstand('bruker-1')).toBe('pa')
    expect(Object.fromEntries(n.hosServeren)).toEqual({ [NYTT]: 'bruker-1' })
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

  it('leser bindingen der appen fører den inn, og har de samme grensene som serveren', () => {
    expect(kilde).toContain(`const BINDINGSBASE = '${BINDINGSBASE}'`)
    expect(kilde).toContain(`const BINDINGSLAGER = '${BINDINGSLAGER}'`)
    expect(kilde).toContain(`const BINDINGSNOKKEL = '${BINDINGSNOKKEL}'`)
    expect(kilde).toContain(`const MAKS_TITTEL = ${MAKS_TITTEL}`)
    expect(kilde).toContain(`const MAKS_TEKST = ${MAKS_TEKST}`)
    expect(kilde).toContain(`const MERKEFORM = ${VARSELMERKE.toString()}`)
    expect(kilde).toContain(`const TITTEL = '${FAST_VARSEL.tittel}'`)
    expect(kilde).toContain(`const TEKST = '${FAST_VARSEL.tekst}'`)
    expect(kilde).toContain(`const MERKE = '${FAST_VARSEL.merke}'`)
  })

  /**
   * Tjenestearbeideren med sin egen IndexedDB (`idb`, den appen binder enheten i): `push` gir
   * tittelen, teksten, adressen og merket på varselet en push med `data` viser; `trykk` trykker
   * på et varsel (det siste som ble vist, eller med `data`).
   */
  function arbeider(idb = new IDBFactory()) {
    const lyttere: Record<string, (h: unknown) => void> = {}
    type Vist = { tittel: string; tekst: string; sti: string; merke: string; data: unknown; close: () => void }
    const vist: Vist[] = []
    const apnet: string[] = []
    const kall: string[] = []
    new Function('self', kilde)({
      indexedDB: idb,
      registration: {
        scope: 'https://ousfar.example/',
        showNotification: async (tittel: string, v: { body: string; tag: string; data: { sti: string } }) => {
          const varsel = { tittel, tekst: v.body, sti: v.data.sti, merke: v.tag, data: v.data, close: () => void vist.splice(vist.indexOf(varsel), 1) }
          vist.push(varsel)
        },
        getNotifications: async () => [...vist],
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (url: string) => apnet.push(url),
        claim: async () => void kall.push('claim'),
      },
      skipWaiting: async () => void kall.push('skipWaiting'),
      addEventListener: (navn: string, f: (h: unknown) => void) => (lyttere[navn] = f),
    })
    const vent = async (send: (waitUntil: (p: Promise<unknown>) => void) => void) => {
      let venter: Promise<unknown> = Promise.resolve()
      send((p) => (venter = p))
      await venter
    }
    return {
      idb,
      apnet,
      kall,
      vist,
      installer: () => lyttere.install!({}),
      aktiver: () => vent((waitUntil) => lyttere.activate!({ waitUntil })),
      push: async (data: unknown) => {
        await vent((waitUntil) => lyttere.push!({ data: { json: () => data }, waitUntil }))
        return vist.at(-1)!
      },
      trykk: (data: unknown) => vent((waitUntil) => lyttere.notificationclick!({ notification: { close: () => undefined, data }, waitUntil })),
    }
  }

  const ada = '0f8e3c1a-aaaa-4222-8333-944445555666'
  const bo = '0f8e3c1a-bbbb-4222-8333-944445555666'
  const gruppe = '0f8e3c1a-1111-4222-8333-944445555666'
  const tilAda = (tekst = 'Bo har skrevet en melding i Sandkasse.', sti = chatadresse({ type: 'gruppe', id: gruppe }), merke = `chat:gruppe:${gruppe}`) =>
    tilEnheten({ tittel: FAST_VARSEL.tittel, tekst, sti, merke }, ada)
  const fast = (sti: string) => ({ tittel: FAST_VARSEL.tittel, tekst: FAST_VARSEL.tekst, merke: FAST_VARSEL.merke, sti })
  const uten = ({ close: _c, data: _d, ...v }: { close: unknown; data: unknown; tittel: string; tekst: string; sti: string; merke: string }) => v

  it('viser hva varselet gjelder, med eget merke, når enheten er bundet til mottakeren', async () => {
    const t = arbeider()
    expect(await bindEnheten(bindingFor(ada, null), t.idb)).toBe(true)
    expect(uten(await t.push(tilAda()))).toEqual({
      tittel: FAST_VARSEL.tittel,
      tekst: 'Bo har skrevet en melding i Sandkasse.',
      sti: `#/chat/gruppe/${gruppe}`,
      merke: `chat:gruppe:${gruppe}`,
    })
    // Ulike hendelser har ulike merker og erstatter ikke hverandre; flere om samme samtale samles.
    await t.push(tilAda('Bo har sendt deg en melding.', chatadresse({ type: 'direkte', id: gruppe }), `chat:direkte:${gruppe}`))
    expect(new Set(t.vist.map((v) => v.merke))).toEqual(new Set([`chat:gruppe:${gruppe}`, `chat:direkte:${gruppe}`]))
    // En planlagt påminnelse med eierprosjektets tittel og tekst.
    const kalender = tilEnheten({ tittel: 'Påminnelse fra kalenderen', tekst: 'Du har en vakt eller oppgave i kalenderen. Trykk for å se den.', sti: kalenderadresse(undefined, '2026-12-09', gruppe), merke: 'kalender:x' }, ada)
    expect(uten(await t.push(kalender))).toMatchObject({ tittel: 'Påminnelse fra kalenderen', sti: kalender.informativt.sti, merke: 'kalender:x' })
  })

  it('viser den faste teksten og bare delen av appen når enheten ikke er bundet til mottakeren', async () => {
    const t = arbeider()
    // Ingen binding.
    expect(uten(await t.push(tilAda()))).toEqual(fast('#/chat'))
    // Bundet til en annen konto (en annen har logget inn).
    await bindEnheten(bindingFor(bo, null), t.idb)
    expect(uten(await t.push(tilAda()))).toEqual(fast('#/chat'))
    // Bindingen er gått ut (en økt uten «Hold meg innlogget» som har nådd grensen).
    await bindEnheten({ konto: ada, utloper: Date.now() - 1 }, t.idb)
    expect(uten(await t.push(tilAda()))).toEqual(fast('#/chat'))
    // Fjernet ved utlogging.
    await bindEnheten(bindingFor(ada, 60_000), t.idb)
    expect(uten(await t.push(tilAda()))).toMatchObject({ tekst: 'Bo har skrevet en melding i Sandkasse.' })
    await losEnheten(t.idb)
    expect(await lesBinding(t.idb)).toBeNull()
    expect(uten(await t.push(tilAda()))).toEqual(fast('#/chat'))
  })

  it('viser den faste teksten når innholdet mangler eller ikke har formen, også når enheten er bundet', async () => {
    const t = arbeider()
    await bindEnheten(bindingFor(ada, null), t.idb)
    const god = tilAda()
    for (const informativt of [
      undefined,
      null,
      { ...god.informativt, mottaker: undefined },
      { ...god.informativt, tittel: '' },
      { ...god.informativt, tittel: 'x'.repeat(MAKS_TITTEL + 1) },
      { ...god.informativt, tekst: 'x'.repeat(MAKS_TEKST + 1) },
      { ...god.informativt, sti: 'javascript:alert(1)' },
      { ...god.informativt, merke: 'med mellomrom' },
    ]) {
      expect(uten(await t.push({ ...god, informativt })), JSON.stringify(informativt)).toEqual(fast('#/chat'))
    }
    for (const data of [{}, null, { tittel: 'Sandkasse-gruppa', tekst: '3 uleste meldinger', sti: '#/chat/gruppe/x', merke: 'chat' }]) {
      expect([(await t.push(data)).tittel, (await t.push(data)).tekst]).toEqual([FAST_VARSEL.tittel, FAST_VARSEL.tekst])
    }
  })

  it('viser den faste teksten når lageret ikke kan leses', async () => {
    const t = arbeider(null as unknown as IDBFactory)
    expect(uten(await t.push(tilAda()))).toEqual(fast('#/chat'))
  })

  it('åpner hendelsen ved trykk bare mens enheten er bundet til mottakeren, ellers delen av appen', async () => {
    const t = arbeider()
    await bindEnheten(bindingFor(ada, null), t.idb)
    const varsel = await t.push(tilAda())
    await t.trykk(varsel.data)
    // Logget ut mellom visningen og trykket.
    await losEnheten(t.idb)
    await t.trykk(varsel.data)
    await t.trykk({ sti: 'javascript:alert(1)', mottaker: ada })
    expect(t.apnet).toEqual([`https://ousfar.example/#/chat/gruppe/${gruppe}`, 'https://ousfar.example/#/chat', 'https://ousfar.example/#/'])
  })

  it('åpner bare den delen av appen et nøytralt varsel gjelder, og forsiden når adressen ikke er godkjent', async () => {
    const t = arbeider()
    const id = '0f8e3c1a-1111-4222-8333-944445555666'
    const adresser = [chatadresse({ type: 'gruppe', id }), chatadresse({ type: 'direkte', id }), chatadresse(), kalenderadresse(undefined, '2026-12-01', id), kalenderadresse('mine', undefined, id)]
    for (const sti of adresser) {
      const del = (await t.push({ sti })).sti
      expect(lesRute(del).side, sti).toBe(lesRute(sti).side)
      expect(del).toMatch(/^#\/[a-z]+$/)
    }
    for (const fremmed of ['javascript:alert(1)', 'https://evil.example/#/chat', 42, undefined]) expect((await t.push({ sti: fremmed })).sti).toBe('#/')
    await t.trykk({ sti: chatadresse({ type: 'gruppe', id }) })
    await t.trykk({ sti: kalenderadresse(undefined, '2026-12-01', id) })
    await t.trykk({ sti: 'javascript:alert(1)' })
    expect(t.apnet).toEqual(['https://ousfar.example/#/chat', 'https://ousfar.example/#/kalender', 'https://ousfar.example/#/'])
  })

  it('sender den faste teksten i feltene enhver tjenestearbeider leser, så en eldre aldri viser mer', async () => {
    const id = '0f8e3c1a-1111-4222-8333-944445555666'
    for (const sti of [chatadresse({ type: 'gruppe', id }), kalenderadresse(undefined, '2026-12-01', id), '#/', 'javascript:alert(1)']) {
      const { informativt, ...felt } = tilEnheten({ tittel: 'Gruppa', tekst: 'Bo har skrevet', sti, merke: `chat:gruppe:${id}` }, ada)
      // En tjenestearbeider fra før 30.11 viste tittel, tekst, merke og adresse slik de kom.
      expect(felt).toEqual({ ...FAST_VARSEL, sti: delAvAppen(sti) })
      expect(informativt.mottaker).toBe(ada)
      // Den nye uten binding viser det samme.
      expect(uten(await arbeider().push({ ...felt, informativt }))).toEqual(fast(delAvAppen(sti)))
    }
  })

  it('tar over med en gang ved en ny versjon, og fjerner varslene den forrige viste', async () => {
    const t = arbeider()
    await t.push({ sti: '#/chat' })
    t.vist.push({ tittel: 'A-gruppen', tekst: 'Ny melding i gruppechatten', sti: '#/chat/gruppe/x', merke: 'chat:gruppe:x', data: {}, close: () => void t.vist.splice(0, 1) })
    t.installer()
    expect(t.kall).toEqual(['skipWaiting'])
    await t.aktiver()
    expect(t.kall).toEqual(['skipWaiting', 'claim'])
    expect(t.vist).toEqual([])
  })

  it('mellomlagrer ingenting og svarer ikke på forespørsler', () => {
    expect(kilde).not.toMatch(/addEventListener\('fetch'|caches\./)
  })
})
