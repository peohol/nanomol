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
import { MAKS_STI, VARSELSTI } from '@delt/enhetsvarsel'
import { AnnenKonto } from '../auth/annenkonto'
import { IDBFactory } from 'fake-indexeddb'
import { APNE_MELDING, EIERNOKKEL, IKKE_AVSLUTTET, TJENESTEARBEIDER } from '../chatvarsler/enhet'
import { lagVisningslager, VISNINGSBASE, VISNINGSNOKKEL, VISNINGSTABELL } from '../chatvarsler/visning'
import { falskNettleser, NOKKEL, NYTT, port, type Nettleseroppsett } from './hjelp/pushnettleser'

const A = 'https://fcm.googleapis.com/fcm/send/a'

/** Nettleseren med én fane. */
function oppsett(o: Nettleseroppsett = {}) {
  const n = falskNettleser(o)
  return { ...n, varsler: n.fane() }
}

describe('tilstanden', () => {
  it('er «ustottet» uten push i nettleseren, og «hjemskjerm» i Safari på iPhone utenfor Hjem-skjermen', async () => {
    expect(await oppsett({ stotte: false }).varsler.tilstand('bruker-1')).toBe('ustottet')
    expect(await oppsett({ stotte: false, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1' }).varsler.tilstand('bruker-1')).toBe('hjemskjerm')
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
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-1')
    // Bare med innloggingen til den som slo på (`auth/kontobundet.ts`).
    expect(o.server.lagre).toHaveBeenCalledWith(expect.anything(), 'bruker-1')
  })

  it('knytter ikke abonnementet til en annen konto som har logget inn imens', async () => {
    const o = oppsett()
    // Kontoen er byttet før abonnementet lagres: kallet sendes ikke (`AnnenKonto`).
    vi.mocked(o.server.lagre).mockRejectedValueOnce(new Error('Du er ikke lenger logget inn som den som gjorde valget, så det er ikke lagret.'))
    await expect(o.varsler.slaPa('bruker-1')).rejects.toThrow('ikke lenger logget inn')
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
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
    expect(await o.varsler.tilstand('bruker-1')).toBe('av')
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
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
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
  })

  it('avslutter på enheten og glemmer eieren også når serveren ikke svarer', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1' })
    vi.mocked(o.server.slett).mockRejectedValueOnce(new Error('nettverk'))
    await expect(o.varsler.vedUtlogging('bruker-1')).rejects.toThrow('nettverk')
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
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
      expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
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
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
    expect(Object.fromEntries(o.hosServeren)).toEqual({ [A]: 'bruker-1' })
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
  })

  it('ved innlogging: et abonnement som står på en annen hos serveren, avsluttes', async () => {
    const o = oppsett({ tillatelse: 'granted', abonnement: A, eier: 'bruker-2', konto: 'bruker-2', rader: { [A]: 'bruker-1' } })
    await o.varsler.synk('bruker-2')
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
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

  it('avviser den, avregistreres tjenestearbeideren, som tar abonnementet med seg', async () => {
    const o = eget({ avslutt: 'avvist' })
    expect(await o.varsler.slaAv('bruker-1')).toBe('av')
    expect(o.fra!.unsubscribe).toHaveBeenCalled()
    expect(o.unregister).toHaveBeenCalled()
    expect(o.abonnert.size).toBe(0)
    expect(o.slettet).toEqual([A])
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
  })

  it('svarer den ikke innen fristen, avregistreres tjenestearbeideren', async () => {
    const o = eget({ avslutt: 'henger', frist: 10 })
    await o.varsler.vedUtlogging('bruker-1')
    expect(o.unregister).toHaveBeenCalled()
    expect(o.levert(A)).toBe(false)
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
  })

  it('svarer den «nei» uten at abonnementet står, er det avsluttet', async () => {
    const o = eget({ avslutt: 'usann' })
    o.fra!.unsubscribe.mockImplementationOnce(async () => {
      o.abonnert.clear()
      return false
    })
    expect(await o.varsler.slaAv('bruker-1')).toBe('av')
    expect(o.unregister).not.toHaveBeenCalled()
  })

  it('står abonnementet etter begge, sier appen det: feilen vises, eieren står og bryteren står på; den neste prøver igjen', async () => {
    const o = eget({ avslutt: 'usann', avregistrer: 'avvist' })
    await expect(o.varsler.slaAv('bruker-1')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(o.levert(A)).toBe(true)
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-1')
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
    expect(o.lager.has(EIERNOKKEL)).toBe(false)
    expect(await o.varsler.tilstand('bruker-2')).toBe('av')
    // Bruker-2 slår på: abonnementet er hens.
    expect(await o.varsler.slaPa('bruker-2')).toBe('pa')
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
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
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
    expect(await o.varsler.tilstand('bruker-2')).toBe('pa')
    expect(o.lagret.map((x) => x.endepunkt)).toEqual([NYTT])
    // En ny, sen avslåing eller utlogging fra bruker-1 rører det ikke.
    await expect(o.varsler.slaAv('bruker-1')).rejects.toBeInstanceOf(AnnenKonto)
    await o.varsler.vedUtlogging('bruker-1')
    expect(await o.varsler.tilstand('bruker-2')).toBe('pa')
    expect(o.lager.get(EIERNOKKEL)).toBe('bruker-2')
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
    expect(n.lager.get(EIERNOKKEL)).toBe('bruker-2')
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
    expect(n.lager.get(EIERNOKKEL)).toBe('bruker-2')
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
    expect(n.lager.has(EIERNOKKEL)).toBe(false)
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
    expect(n.lager.get(EIERNOKKEL)).toBe('bruker-2')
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
    expect(n.lager.has(EIERNOKKEL)).toBe(false)
  })

  it('en utlogging som kjører etter at utloggingen er ferdig, avslutter fortsatt abonnementet på enheten', async () => {
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', rader: { [A]: 'bruker-1' } })
    n.okt.konto = null
    await n.fane().vedUtlogging('bruker-1')
    expect(n.fra!.unsubscribe).toHaveBeenCalled()
    // Uten innlogging sendes ingen sletting; push-tjenesten sier at endepunktet er borte ved neste varsel.
    expect(n.slettet).toEqual([])
    expect(n.lager.has(EIERNOKKEL)).toBe(false)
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
  /** Som `avsluttVarslerVedUtlogging`: først viser varslene ikke innhold, så avsluttes enheten. */
  const loggUt = (n: ReturnType<typeof toFaner>, fane = n.en) => {
    n.visning.innlogget = null
    return fane.vedUtlogging('bruker-1')
  }

  it('en synkronisering som henger på serveren i den andre fanen, holder ikke avslutningen, og bruker-2 slipper til innen fristen', async () => {
    const n = toFaner({ serverfrist: 50 })
    const slippLagringen = n.holdTilbake('lagre')
    const slippSlettingen = n.holdTilbake('slett')
    expect(n.viserInnhold()).toBe(true)
    const synk = n.to.synk('bruker-1').catch((e: unknown) => e)
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    let ferdig = false
    const ut = loggUt(n).then(() => (ferdig = true))
    // Med en gang, mens fane 2 holder enheten: ingen innhold, og abonnementet er avsluttet.
    expect(n.viserInnhold()).toBe(false)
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
    expect(n.lager.get(EIERNOKKEL)).toBe('bruker-2')
    expect(n.viserInnhold()).toBe(true)
    expect(await n.en.tilstand('bruker-2')).toBe('pa')
  })

  it('avslutter på enheten innen utloggingsfristen, også når nettleseren henger og den andre fanen holder enheten', async () => {
    const n = toFaner({ avslutt: 'henger' })
    n.holdTilbake('lagre')
    void n.to.synk('bruker-1').catch(() => undefined)
    await vi.waitFor(() => expect(n.server.lagre).toHaveBeenCalled())
    const start = Date.now()
    void loggUt(n).catch(() => undefined)
    await vi.waitFor(() => expect(n.abonnert.size).toBe(0), { timeout: 3000 })
    // Én frist for avslutningen og så avregistreringen, godt innenfor de tre sekundene utloggingen venter.
    expect(Date.now() - start).toBeLessThan(2000)
    expect(n.unregister).toHaveBeenCalled()
  }, 10_000)

  it('regner ikke en avlesning som feiler, som avsluttet: feilen kastes, og eieren står', async () => {
    const n = toFaner()
    n.fra!.unsubscribe.mockImplementationOnce(async () => {
      n.atferd.les = 'avvist'
      throw new DOMException('Avvist.', 'InvalidStateError')
    })
    await expect(n.en.slaAv('bruker-1')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(n.levert(A)).toBe(true)
    expect(n.lager.get(EIERNOKKEL)).toBe('bruker-1')
    n.atferd.les = 'ok'
    expect(await n.en.tilstand('bruker-1')).toBe('pa')
  })

  it('når ingenting lykkes: utloggingen sier fra, varslene viser ikke innhold, og innloggingssiden og den neste kontoen får vite det', async () => {
    const n = toFaner({ avslutt: 'usann', avregistrer: 'avvist' })
    vi.mocked(n.server.slett).mockRejectedValueOnce(new Error('nettverk'))
    await expect(loggUt(n)).rejects.toThrow(IKKE_AVSLUTTET)
    expect(n.levert(A)).toBe(true)
    expect(n.hosServeren.get(A)).toBe('bruker-1')
    n.byttKonto(null)
    expect(n.viserInnhold()).toBe(false)
    expect(await n.en.uavklart(null)).toBe(true)
    // Bruker-2 logger inn: fortsatt uten innhold, og bryteren sier fra.
    n.byttKonto('bruker-2')
    expect(n.viserInnhold()).toBe(false)
    await expect(n.to.synk('bruker-2')).rejects.toThrow(IKKE_AVSLUTTET)
    expect(await n.to.uavklart('bruker-2')).toBe(true)
    await expect(n.to.ryddEnheten('bruker-2')).rejects.toThrow(IKKE_AVSLUTTET)
    // Nettleseren svarer igjen: «Slå av varslene i denne nettleseren» avslutter det, uten serveren.
    n.atferd.avslutt = 'ok'
    await n.to.ryddEnheten('bruker-2')
    expect(n.levert(A)).toBe(false)
    expect(await n.to.uavklart('bruker-2')).toBe(false)
    expect(await n.en.uavklart(null)).toBe(false)
    expect(vi.mocked(n.server.slett).mock.calls.every(([, b]) => b === 'bruker-1')).toBe(true)
  })

  it('sier ikke fra om abonnementet til den som er logget inn, eller når det ikke finnes', async () => {
    const n = toFaner()
    expect(await n.en.uavklart('bruker-1')).toBe(false)
    expect(await n.en.uavklart('bruker-2')).toBe(true)
    await n.en.slaAv('bruker-1')
    expect(await n.en.uavklart(null)).toBe(false)
  })
})

describe('samme konto i to faner', () => {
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

  it('leser den samme visningen som appen fører inn', () => {
    expect(kilde).toContain(`const VISNINGSBASE = '${VISNINGSBASE}'`)
    expect(kilde).toContain(`const VISNINGSTABELL = '${VISNINGSTABELL}'`)
    expect(kilde).toContain(`const VISNINGSNOKKEL = '${VISNINGSNOKKEL}'`)
  })

  describe('innholdet i varselet', () => {
    const innhold = { tittel: 'Sandkasse-gruppa', tekst: '3 uleste meldinger', sti: '#/chat', merke: 'chat' }
    const NOYTRALT = ['OUSFAR', 'Du har et nytt varsel']
    /** Tjenestearbeideren med IndexedDB (`idb`); gir tittelen og teksten på varselet en push viser. */
    function arbeider(idb: unknown) {
      const lyttere: Record<string, (h: unknown) => void> = {}
      const vist: string[][] = []
      new Function('self', kilde)({
        registration: { scope: 'https://ousfar.example/', showNotification: async (tittel: string, v: { body: string }) => vist.push([tittel, v.body]) },
        clients: { matchAll: async () => [], openWindow: async () => undefined, claim: async () => undefined },
        skipWaiting: async () => undefined,
        addEventListener: (navn: string, f: (h: unknown) => void) => (lyttere[navn] = f),
        indexedDB: idb,
      })
      return async () => {
        let venter: Promise<unknown> = Promise.resolve()
        lyttere.push!({ data: { json: () => innhold }, waitUntil: (p: Promise<unknown>) => (venter = p) })
        await venter
        return vist.at(-1)
      }
    }

    it('vises bare når kontoen som er logget inn, er den abonnementet hører til', async () => {
      const idb = new IDBFactory()
      const visning = lagVisningslager(idb)
      const push = arbeider(idb)
      // Ingenting ført inn ennå (som før appen er åpnet etter oppdateringen): uten innhold.
      expect(await push()).toEqual(NOYTRALT)
      await visning.skriv({ innlogget: 'bruker-1', eier: 'bruker-1' })
      expect(await push()).toEqual([innhold.tittel, innhold.tekst])
      // Utlogget: uten innhold, selv om abonnementet står.
      await visning.skriv({ innlogget: null })
      expect(await push()).toEqual(NOYTRALT)
      // En annen konto logget inn mens abonnementet til bruker-1 står: uten innhold.
      await visning.skriv({ innlogget: 'bruker-2' })
      expect(await push()).toEqual(NOYTRALT)
      await visning.skriv({ eier: 'bruker-2' })
      expect(await push()).toEqual([innhold.tittel, innhold.tekst])
      await visning.skriv({ eier: null })
      expect(await push()).toEqual(NOYTRALT)
    })

    it('vises ikke når visningen ikke kan leses', async () => {
      expect(await arbeider(undefined)()).toEqual(NOYTRALT)
      expect(await arbeider({ open: () => { throw new Error('blokkert') } })()).toEqual(NOYTRALT)
      expect(await arbeider({ open: () => ({}) })()).toEqual(NOYTRALT)
    }, 10_000)

    it('appen fører inn endringene i rekkefølge, og uten IndexedDB lagres ingenting', async () => {
      const idb = new IDBFactory()
      const visning = lagVisningslager(idb)
      await Promise.all([visning.skriv({ innlogget: 'bruker-1' }), visning.skriv({ eier: 'bruker-1' }), visning.skriv({ innlogget: null })])
      expect(await arbeider(idb)()).toEqual(NOYTRALT)
      await visning.skriv({ innlogget: 'bruker-1' })
      expect(await arbeider(idb)()).toEqual([innhold.tittel, innhold.tekst])
      expect(await lagVisningslager(null).skriv({ innlogget: 'bruker-1' })).toBe(false)
    })
  })

  it('mellomlagrer ingenting og svarer ikke på forespørsler', () => {
    expect(kilde).not.toMatch(/addEventListener\('fetch'|caches\./)
  })
})
