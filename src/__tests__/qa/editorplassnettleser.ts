/**
 * Nettleserkontrollen av plassen rikteksteditoren står på mens den hentes
 * (`Editorramme.tsx`, `Rikteksteditorlast.tsx`, #1079). I det lokale
 * testmiljøet (docs/qa-testmiljo.md):
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/editorplassnettleser.ts
 *
 * Hvert skjema åpnes to ganger: én gang med editoren hentet på forhånd, som
 * fasit, og én gang med hentingen av den holdt igjen til plassen er målt.
 * Plassen skal være like høy som editoren blir, og fokuset skal stå der det
 * ville stått med editoren, og følge med over til den når den kommer.
 *
 * E1/E2 Tekstskjemaet på fagsiden, PC og mobil (vanlig, justerbar høyde,
 *       første felt i skjemaet).
 * E3/E4 Kommentarfeltet i en diskusjon, PC og mobil (kompakt, `autofokus`).
 * E5    Har brukeren flyttet fokuset til et annet felt mens editoren hentes,
 *       blir det stående der når editoren kommer.
 */
import { arkiverTidligereGrupper, innen, klient, krev, lagKontroll, rpc, vent, type Side } from './kontroll'
import { sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('editorplass')
const PC = { viewport: { width: 1280, height: 800 } }
const MOBIL = { viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true }
const STOFF = 'sertralin'
const PREFIKS = 'Syntetisk editorplass '
const DOK = (tekst: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })
/** Editoren og redigeringsbiblioteket i bygget (`vite.config.ts`, `manualChunks`). */
const EDITORKODE = /\/assets\/[^/]*(Rikteksteditor|riktekstbibliotek)-[^/]*\.js$/

/** Det som måles: høyden på editoren og skjemaet rundt, og hvor fokuset står. */
interface Maling {
  editor: number
  skjema: number
  fokus: string
}

const mal = (side: Side, skjema: string): Promise<Maling> =>
  side.evaluate((skjemavelger: string) => {
    const hoyde = (e: Element | null | undefined) => Math.round((e?.getBoundingClientRect().height ?? 0) * 10) / 10
    const editor = document.querySelector('.rikteksteditor')
    const aktivt = document.activeElement
    const fokus = !aktivt || aktivt === document.body
      ? 'ingen'
      : aktivt.closest('.rikteksteditor')
        ? `teksten${aktivt.classList.contains('ProseMirror') ? ' i editoren' : ' på plassen'}`
        : `${aktivt.tagName.toLowerCase()} «${aktivt.getAttribute('aria-label') ?? aktivt.getAttribute('placeholder') ?? ''}»`
    return { editor: hoyde(editor), skjema: hoyde(editor?.closest(skjemavelger)), fokus }
  }, skjema)

/**
 * Holder hentingen av editoren igjen til `slipp`. Settes før siden lastes, så
 * også forhåndslastingen når nettleseren har tid til overs, holdes igjen.
 */
async function holdEditoren(side: Side) {
  let slipp = () => {}
  const sluppet = new Promise<void>((ok) => (slipp = ok))
  let holdt = 0
  await side.route(EDITORKODE, async (rute: Side) => {
    holdt++
    await sluppet
    await rute.fallback().catch(() => undefined)
  })
  return { slipp, holdt: () => holdt }
}

/** Ett skjema: hvordan det åpnes, og elementet rundt editoren som høyden måles på. */
interface Skjema {
  apne: (side: Side) => Promise<void>
  ramme: string
}

/**
 * Åpner skjemaet i en ny kontekst, først med editoren hentet på forhånd, så
 * med den holdt igjen, og sammenligner. `forFokus` flytter fokuset før
 * editoren slippes inn (E5).
 */
async function sammenlign(
  ny: (valg: Record<string, unknown>) => Promise<Side>,
  valg: Record<string, unknown>,
  skjema: Skjema,
  navn: string,
  forFokus?: (side: Side) => Promise<string>,
): Promise<string> {
  const fasitside: Side = paa(await ny(valg))
  await skjema.apne(fasitside)
  await fasitside.locator('.rikteksteditor .ProseMirror').waitFor({ timeout: 30_000 })
  await vent(400)
  const fasit = await mal(fasitside, skjema.ramme)
  await bilde(fasitside, `${navn}-1-forhandslastet`)
  await fasitside.context().close()

  const side: Side = paa(await ny({ ...valg, holdEditoren: true }))
  const hold = (side as { __hold: Awaited<ReturnType<typeof holdEditoren>> }).__hold
  try {
    await skjema.apne(side)
    await side.locator('.rikteksteditor[aria-busy="true"]').waitFor({ timeout: 10_000 })
    krev(hold.holdt() > 0, 'editoren ble ikke holdt igjen')
    await vent(400)
    const plass = await mal(side, skjema.ramme)
    await bilde(side, `${navn}-2-plassen`)
    const forventet = forFokus ? await forFokus(side) : fasit.fokus.replace('i editoren', 'på plassen')
    if (forFokus) await vent(200)
    const etterFlytting = forFokus ? await mal(side, skjema.ramme) : plass

    hold.slipp()
    await side.locator('.rikteksteditor .ProseMirror').waitFor({ timeout: 30_000 })
    await vent(600)
    const etter = await mal(side, skjema.ramme)
    await bilde(side, `${navn}-3-editoren`)

    krev(Math.abs(plass.editor - fasit.editor) <= 1, `plassen er ${plass.editor} px høy, editoren ${fasit.editor} px`)
    krev(Math.abs(plass.skjema - fasit.skjema) <= 1, `skjemaet er ${plass.skjema} px høyt med plassen, ${fasit.skjema} px med editoren`)
    krev(Math.abs(etter.editor - fasit.editor) <= 1, `editoren ble ${etter.editor} px høy etter hentingen, ${fasit.editor} px forhåndslastet`)
    krev(etterFlytting.fokus === forventet, `fokuset står i ${etterFlytting.fokus} mens editoren hentes, ventet ${forventet}`)
    const ventetEtter = forFokus ? forventet : fasit.fokus
    krev(etter.fokus === ventetEtter, `fokuset står i ${etter.fokus} når editoren er kommet, ventet ${ventetEtter}`)
    return `høyde ${plass.editor}/${fasit.editor} px (skjema ${plass.skjema}/${fasit.skjema}), fokus: ${plass.fokus} → ${etter.fokus}`
  } finally {
    hold.slipp()
    await side.context().close().catch(() => undefined)
  }
}

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const miljo = await apneTestmiljo()
try {
  const admin = await klient(s, 'qa-admin', adminpassord)
  await arkiverTidligereGrupper(admin, PREFIKS)
  const gruppe = await rpc<string>(admin, 'opprett_gruppe', { navn: `${PREFIKS}${new Date().toISOString().slice(11, 19)}`, beskrivelse: 'Nettleserkontroll (syntetisk).', fagmiljo: null })
  await rpc(admin, 'opprett_diskusjon', {
    side: `gruppe:${gruppe}`, tittel: 'Syntetisk tråd', tekst: DOK('Syntetisk spørsmål.'), kategori: null, ny_kategori: 'Syntetisk', ny_emoji: '🧪',
  })

  // Hver åpning i en ny kontekst: ingenting hentet eller lagret fra før.
  const ny = async ({ holdEditoren: holdes, ...valg }: Record<string, unknown>): Promise<Side> => {
    const side: Side = await miljo.brukerside('qa-admin', adminpassord, valg)
    if (holdes) (side as { __hold: unknown }).__hold = await holdEditoren(side)
    await side.goto(`${miljo.url}/#/`)
    return side
  }

  const tekstskjema: Skjema = {
    ramme: '.modallag__panel',
    apne: async (side) => {
      await side.goto(`${miljo.url}/#/stoff/${STOFF}`)
      await side.locator('.stoffside__paneler[aria-busy="false"]').waitFor({ timeout: 30_000 })
      await side.getByRole('button', { name: 'Rediger', exact: true }).first().click()
      await side.locator('.stoffside__paneler[aria-busy="false"]').waitFor({ timeout: 30_000 })
      // Et panel med bare tekst: skjemaet har editoren som første felt.
      await side.locator('button[aria-label^="Rediger: "], button[aria-label^="Legg til: "]').first().waitFor({ timeout: 10_000 })
      for (const knapp of await side.locator('button[aria-label^="Rediger: "], button[aria-label^="Legg til: "]').all()) {
        if (!(await knapp.isVisible())) continue
        await knapp.click()
        await side.locator('.modallag__panel .redigering').waitFor({ timeout: 10_000 })
        const forst = await side.evaluate(() => document.querySelector('.redigering :is(input, textarea, .rikteksteditor)')?.className ?? '')
        if (forst.includes('rikteksteditor')) return
        await side.keyboard.press('Escape')
        await innen(5_000, 'skjemaet lukket', async () => (await side.locator('.modallag__panel').count()) === 0)
      }
      throw new Error('fant ikke et tekstskjema på fagsiden')
    },
  }

  const kommentarfelt: Skjema = {
    ramme: '.kommentarskriver',
    apne: async (side) => {
      await side.goto(`${miljo.url}/#/grupper/${gruppe}`)
      const panel = side.locator('.diskusjonspanel')
      await side.locator('.diskusjonsboble:visible, .diskusjonsknapp:visible, .diskusjonspanel:visible').first().waitFor({ timeout: 30_000 })
      await vent(1000)
      if (!(await panel.isVisible())) await side.locator('.diskusjonsboble:visible, .diskusjonsknapp:visible').first().click()
      await panel.locator('.traadknapp', { hasText: 'Syntetisk tråd' }).click({ timeout: 20_000 })
      await panel.getByText('Syntetisk spørsmål.').waitFor({ timeout: 20_000 })
      await panel.getByRole('button', { name: 'Skriv en kommentar' }).click()
    },
  }

  await punkt('E1 PC: tekstskjemaet på fagsiden', () => sammenlign(ny, PC, tekstskjema, 'e1-pc-tekst'))
  await punkt('E2 mobil: tekstskjemaet på fagsiden', () => sammenlign(ny, MOBIL, tekstskjema, 'e2-mobil-tekst'))
  await punkt('E3 PC: kommentarfeltet i en diskusjon', () => sammenlign(ny, PC, kommentarfelt, 'e3-pc-kommentar'))
  await punkt('E4 mobil: kommentarfeltet i en diskusjon', () => sammenlign(ny, MOBIL, kommentarfelt, 'e4-mobil-kommentar'))
  await punkt('E5 PC: fokuset blir i feltet brukeren flyttet seg til', () =>
    sammenlign(ny, PC, tekstskjema, 'e5-pc-flyttet', async (side) => {
      // Et annet felt i skjemaet, som søket etter en referanse.
      await side.locator('.modallag__panel input:visible').first().focus()
      const flyttet = await mal(side, tekstskjema.ramme)
      krev(flyttet.fokus !== 'ingen' && !flyttet.fokus.startsWith('teksten'), `fokuset ble ikke flyttet: ${flyttet.fokus}`)
      return flyttet.fokus
    }),
  )
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
rapport()
