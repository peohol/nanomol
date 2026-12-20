/**
 * Skjermbildene til kalenderveiledningen for medarbeiderne (#794), tatt med
 * den syntetiske kontoen Testo Testesen, en vanlig kollega, i det syntetiske
 * laboratoriet (`kalenderguideData.ts`) i det lokale testmiljøet
 * (docs/qa-testmiljo.md). Teksten står i `kalenderguideTekst.ts`, og PDF-en
 * settes sammen med det felles oppsettet i `guidePdf.ts`.
 *
 * Bildene og PDF-en (`kalenderguide.pdf`) legges i `GUIDE_MAPPE` (standard
 * /tmp/kalenderguide). Kjøringen stopper før PDF-en lages om et steg feilet
 * eller et bilde teksten viser til ikke ble tatt i denne kjøringen; gamle
 * bilder i mappen teller ikke. Kjøres med
 *
 *   npx vite-node src/__tests__/qa/kalenderguide.ts
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, diffDays, holidayName, startOfWeek } from '@delt/personal/dates'
import { lagGuidePdf } from './guidePdf'
import { GUIDE } from './kalenderguideTekst'
import { byggLaboratoriet, DEG, FERIEN, godkjennOnsket } from './kalenderguideData'
import { lokalSql, startLokalDatabase } from './lokalmiljo'
import { innen } from './personalhjelp'
import { falskPushtjeneste, nokkeltjeneste } from './pushhjelp'
import { apneTestmiljo } from './testmiljo'

type Pw = any

const MAPPE = process.env.GUIDE_MAPPE ?? '/tmp/kalenderguide'
const PC = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'nb-NO', timezoneId: 'Europe/Oslo' }
/** Fargen på ringene rundt det steget handler om (som `.merk` i guidePdf.ts). */
const RING = '#c0563b'

const logg = (tekst: string) => console.log(`[kalenderguide] ${tekst}`)
const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

interface Bildevalg {
  /**
   * Bildet beskjæres til disse elementene og ringene (med `kant` rundt).
   * Standard: innholdet på siden (`main`) og vinduene som er åpne, uten
   * toppmenyen og den tomme margen.
   */
  utsnitt?: Pw[]
  /** Hele vinduet, uten beskjæring. */
  helt?: boolean
  kant?: number
  /** Elementene får en ring rundt seg i bildet; en liste av elementer får én ring rundt alle. */
  ring?: (Pw | Pw[])[]
}

type Boks = { x: number; y: number; width: number; height: number }

/**
 * Boksene til elementene. Et modalt lag (`<dialog>`) fyller hele vinduet;
 * da gjelder panelet inni det.
 */
function boks(l: Pw): Promise<Boks | null> {
  return l.evaluate((el: Element) => {
    const r = (el.tagName === 'DIALOG' && el.firstElementChild ? el.firstElementChild : el).getBoundingClientRect()
    return r.width > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
  })
}

async function bokser(lokatorer: (Pw | Pw[])[]): Promise<Boks[]> {
  const alle: Boks[] = []
  for (const l of lokatorer) {
    if (Array.isArray(l)) {
      alle.push(rundt(await bokser(l)))
      continue
    }
    const b = await boks(l)
    if (!b) throw new Error(`fant ikke ${l}`)
    alle.push(b)
  }
  return alle
}

/** Den minste boksen rundt alle boksene. */
function rundt(b: Boks[]): Boks {
  const x = Math.min(...b.map((v) => v.x))
  const y = Math.min(...b.map((v) => v.y))
  return { x, y, width: Math.max(...b.map((v) => v.x + v.width)) - x, height: Math.max(...b.map((v) => v.y + v.height)) - y }
}

/**
 * Standardutsnittet: det øverste modale vinduet alene når det er åpent, ellers innholdet
 * på siden og de åpne boblene.
 */
async function synlige(side: Pw): Promise<Boks[]> {
  const modale = await side.locator('dialog:modal, [aria-modal="true"]:visible').all()
  const alle = modale.length ? modale.slice(-1) : [side.locator('main').first(), ...(await side.locator('[role="dialog"]:visible, [role="region"]:visible').all())]
  return (await Promise.all(alle.map(boks))).filter((b): b is Boks => b !== null)
}

/** Bildene som er tatt i denne kjøringen. */
const tatt = new Set<string>()

/** Skjermbildet `navn`, med ringer og utsnitt; ringene fjernes etterpå. */
async function bilde(side: Pw, navn: string, { utsnitt, helt = false, kant = 16, ring = [] }: Bildevalg = {}) {
  mkdirSync(MAPPE, { recursive: true })
  await vent(500)
  const ringer = await bokser(ring)
  await side.evaluate(
    ({ ringer, farge }: { ringer: Boks[]; farge: string }) => {
      for (const b of ringer) {
        const d = document.createElement('div')
        d.className = 'qa-guidering'
        Object.assign(d.style, {
          position: 'fixed',
          left: `${b.x - 5}px`,
          top: `${b.y - 5}px`,
          width: `${b.width + 10}px`,
          height: `${b.height + 10}px`,
          border: `3px solid ${farge}`,
          borderRadius: '12px',
          zIndex: '2147483647',
          pointerEvents: 'none',
        })
        // Et modalt vindu ligger i toppsjiktet over alt i body: ringen må inn i det.
        const modale = document.querySelectorAll('dialog:modal')
        const forelder = modale[modale.length - 1] ?? document.body
        forelder.append(d)
        // Et vindu med transform flytter «fixed»; rett opp avviket.
        const r = d.getBoundingClientRect()
        d.style.left = `${2 * (b.x - 5) - r.x}px`
        d.style.top = `${2 * (b.y - 5) - r.y}px`
      }
    },
    { ringer, farge: RING },
  )
  let clip: Boks | undefined
  if (!helt) {
    const b = [...(utsnitt ? await bokser(utsnitt) : await synlige(side)), ...ringer]
    const vindu = side.viewportSize()
    const x = Math.max(0, Math.min(...b.map((v) => v.x)) - kant)
    const y = Math.max(0, Math.min(...b.map((v) => v.y)) - kant)
    const x2 = Math.min(vindu.width, Math.max(...b.map((v) => v.x + v.width)) + kant)
    const y2 = Math.min(vindu.height, Math.max(...b.map((v) => v.y + v.height)) + kant)
    clip = { x, y, width: x2 - x, height: y2 - y }
  }
  await side.screenshot({ path: join(MAPPE, `${navn}.png`), animations: 'disabled', ...(clip ? { clip } : {}) })
  await side.evaluate(() => document.querySelectorAll('.qa-guidering').forEach((d) => d.remove()))
  tatt.add(navn)
  logg(`bilde ${navn}`)
}

/** Navnene på alle bildene teksten viser til. */
const bildene = () => GUIDE.deler.flatMap((d) => d.steg.flatMap((s) => (s.bilde ? [s.bilde] : [])))

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const lab = await byggLaboratoriet(s)
  const meg = lokalSql(s, `select id from personal.medarbeidere where fagmiljo_id = '${lab.fagmiljo}' and bruker_id = '${lab.deg.id}'`)
  const miljo = await apneTestmiljo({ helChromium: true, sprak: 'nb' })
  try {
    const side: Pw = await miljo.brukerside(lab.deg.brukernavn, lab.deg.passord, PC)
    const kontekst = side.context()
    await kontekst.grantPermissions(['notifications'])
    await nokkeltjeneste(kontekst)
    await falskPushtjeneste(kontekst)

    /**
     * Dagene fram til neste arbeidsdag (0 på en vanlig hverdag): bildene av én dag og av uka viser en
     * arbeidsdag også når veiledningen lages i en helg eller på en helligdag.
     */
    const helg = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) || !!holidayName(d, 'no')
    let tilHverdag = 0
    while (helg(addDays(lab.iDag, tilHverdag))) tilHverdag++
    /** Blar `ganger` fram med knappen. */
    const fram = async (knappen: Pw, ganger: number) => {
      for (let i = 0; i < ganger; i++) await knappen.click()
      // Pekeren bort, så forklaringsboblen på knappen ikke kommer med i bildet.
      await side.mouse.move(1, 1)
      await vent(400)
    }
    /** Mandagen i eksempeluka, der Testo legger inn statuser, ferie og aktiviteter (`eksempeluka()`). */
    const uka = lab.eksempeluka
    /** Onsdag i eksempeluka: der Testo legger inn hjemmekontor og gjentakelsen. */
    const onsdag = addDays(uka, 2)
    /** Torsdag i eksempeluka: den nye aktiviteten og plusstegnet i måneden. */
    const torsdag = addDays(uka, 3)
    /** Tirsdag i eksempeluka: der Testo legger inn Møte. */
    const tirsdag = addDays(uka, 1)
    /** Perioden Testo legger inn, fra torsdag i uka etter eksempeluka til tirsdag uka etter der, over helgen. */
    const perioden = { fra: addDays(uka, 10), til: addDays(uka, 15), status: 'Borte' }
    const rolig = async () => {
      await side.waitForLoadState('networkidle').catch(() => undefined)
      await vent(800)
    }
    const til = async (adresse: string) => {
      await side.goto('about:blank')
      await side.goto(`${miljo.url}/${adresse}`)
      await rolig()
    }
    const tilKalenderen = async (adresse = '#/personal/kalender') => {
      await til(adresse)
      await innen(20_000, 'kalenderen', async () => (await side.locator('.kalender').count()) > 0 && (await side.locator('.kal__henter').count()) === 0)
      await vent(500)
    }
    /** Den felles bryteren med etiketten, hele (`Trinnbryter`). */
    const bryter = (etikett: string | RegExp) => side.locator('.trinnbryter').filter({ has: side.getByLabel(etikett, { exact: true }) }).first()
    const velgVisning = async (navn: string) => {
      await bryter('Visning').getByText(navn, { exact: true }).click()
      await rolig()
    }
    const knapp = (navn: string | RegExp) => side.getByRole('button', { name: navn }).or(side.getByRole('link', { name: navn })).first()
    const verktoy = () => side.locator('.kal__verktoy')
    const filtre = () => side.locator('.kal__filtre')
    const celle = (dato: string) => side.locator(`button[data-mal-person="${meg}"][data-mal-dato="${dato}"]`)
    const boble = () => side.locator('[role="dialog"]').last()
    const lukk = async () => {
      await side.keyboard.press('Escape')
      await vent(400)
    }

    /**
     * Ett steg i veiledningen. Feiler det, logges feilen med et bilde av siden,
     * og kjøringen går videre, så én kjøring viser alt som må rettes; den
     * stopper likevel før PDF-en.
     */
    const feilet: string[] = []
    const steg = async (navn: string, arbeid: () => Promise<void>) => {
      try {
        await arbeid()
      } catch (e) {
        feilet.push(navn)
        logg(`FEIL i ${navn}: ${(e as Error).message.split('\n')[0]}`)
        await side.screenshot({ path: join(MAPPE, `feil-${navn}.png`) }).catch(() => undefined)
        await lukk()
        await lukk()
      }
    }
    const meny = () => side.locator('.avkrysningsliste').last()
    /** «Dagen i dag» på forsiden. */
    const dagenIDag = () => side.locator('section').filter({ has: knapp('Gå til kalenderen') }).last()
    /**
     * Bryterne for varslene trykkes direkte, som i kalendervarslernettleser.ts, når de er klare.
     * Et trykk mens den andre bryteren fortsatt lagrer, kan gå tapt; da trykkes det igjen.
     */
    const slaPa = async (bryter: Pw) => {
      for (let forsok = 1; !(await bryter.isChecked()); forsok++) {
        await innen(15_000, 'bryteren klar', async () => !(await bryter.isDisabled()))
        await bryter.evaluate((e: HTMLInputElement) => e.click())
        try {
          await innen(10_000, 'bryteren på', () => bryter.isChecked())
        } catch (e) {
          if (forsok === 3) throw e
        }
      }
    }

    // ── Del 1: finn fram ──────────────────────────────────────────────
    await steg('navigere-1', async () => {
      await til('#/')
      await knapp('Gå til kalenderen').waitFor({ timeout: 20_000 })
      await fram(side.getByRole('button', { name: 'Neste dag' }), tilHverdag)
      await bilde(side, 'navigere-1-forside', { utsnitt: [dagenIDag()], ring: [knapp('Gå til kalenderen')] })
    })
    await steg('navigere-2', async () => {
      await tilKalenderen()
      await bilde(side, 'navigere-2-visning', { utsnitt: [verktoy(), filtre()], ring: [bryter('Visning')] })
      await bilde(side, 'navigere-3-piler', { utsnitt: [verktoy(), filtre()], ring: [knapp('Forrige'), knapp('Neste'), knapp(/I dag/)] })
    })
    await steg('navigere-4', async () => {
      await velgVisning('Måned')
      await bilde(side, 'navigere-4-maned', { ring: [side.locator('.maned__uke').nth(2), side.locator('.maned__dato').nth(9)] })
    })
    await steg('navigere-5', async () => {
      await velgVisning('Tidslinje')
      await bilde(side, 'navigere-5-ar', { utsnitt: [side.locator('main').first(), side.locator('.tidslinje__ramme')], ring: [side.getByRole('group', { name: 'Hopp til måned' })] })
      await velgVisning('Uke')
    })
    await steg('navigere-8', async () => {
      await tilKalenderen()
      await velgVisning('Uke')
      await knapp(/^Fullsidevisning/).click()
      await rolig()
      await bilde(side, 'navigere-8-fullside', { helt: true, ring: [knapp('Filtre og valg'), knapp('Avslutt fullsidevisning')] })
      await knapp('Avslutt fullsidevisning').click()
      await rolig()
    })
    await steg('navigere-6', async () => {
      await til('#/personal/min-plan')
      await bilde(side, 'navigere-6-mine')
    })
    await steg('navigere-7', async () => {
      await til('#/personal/aktiviteter')
      await bilde(side, 'navigere-7-aktiviteter', { ring: [side.locator('.aktiviteter__mine .kal__verktoy')] })
    })

    // ── Del 2: tilpass det du ser ─────────────────────────────────────
    await steg('filter-1', async () => {
      await tilKalenderen()
      await knapp('Fremhev').click()
      await meny().getByRole('checkbox', { name: 'Vakt 1' }).check()
      await meny().getByRole('checkbox', { name: 'Vakt 2' }).check()
      await bilde(side, 'filter-1-fremhev', { utsnitt: [meny(), knapp('Fremhev')], ring: [meny().getByRole('checkbox', { name: 'Vakt 1' }), meny().getByRole('checkbox', { name: 'Vakt 2' })] })
      await lukk()
      await bilde(side, 'filter-2-fremhevet')
      await knapp('Fremhev').click()
      await knapp('Nullstill').click()
      await lukk()
    })
    await steg('filter-3', async () => {
      await knapp('Alle medarbeidere').click()
      await bilde(side, 'filter-3-medarbeidere', { utsnitt: [meny(), knapp('Alle medarbeidere')], ring: [knapp('Vis alle'), knapp('Skjul alle')] })
      await lukk()
    })
    await steg('filter-4', async () => {
      await knapp(/^Helg/).click()
      await rolig()
      await bilde(side, 'filter-4-helg', { ring: [knapp(/^Helg/)] })
      await knapp(/^Helg/).click()
    })
    await steg('filter-5', async () => {
      await velgVisning('Dag')
      await fram(knapp('Neste'), tilHverdag)
      await bilde(side, 'filter-5-dag', { ring: [bryter('Grupper etter'), bryter('Sorter etter')] })
      await velgVisning('Uke')
    })
    await steg('filter-6', async () => {
      await til('#/personal/aktiviteter')
      await bilde(side, 'filter-6-aktiviteter', { ring: [bryter('Vis kategori'), side.getByRole('group', { name: /gjentakende og enkeltstående/ })] })
    })

    // ── Del 3: statuser og aktiviteter ────────────────────────────────
    /** Kalenderen i ukesvisning, bladd fram fra i dag (kalenderen husker hvor du var) til uka som begynner `mandag`. */
    const tilUka = async (mandag: string) => {
      await tilKalenderen()
      await velgVisning('Uke')
      await knapp(/I dag/).click()
      for (let i = diffDays(startOfWeek(lab.iDag), mandag) / 7; i > 0; i--) await knapp('Neste').click()
      await rolig()
    }
    await steg('status-1', async () => {
      await tilUka(uka)
      await celle(onsdag).click()
      await innen(5_000, 'statusmenyen', () => boble().isVisible())
      await bilde(side, 'status-1-velg', { utsnitt: [boble(), celle(onsdag)], ring: [boble().getByRole('button', { name: 'Hjemmekontor', exact: true })] })
      await boble().getByRole('button', { name: 'Hjemmekontor', exact: true }).click()
      await rolig()
    })
    await steg('status-2', async () => {
      await celle(onsdag).click()
      await boble().getByRole('button', { name: 'Merknad' }).click()
      await boble().getByRole('textbox').first().fill('Tilgjengelig på Teams')
      await bilde(side, 'status-2-merknad', { utsnitt: [boble(), celle(onsdag)], ring: [boble().getByRole('button', { name: 'Merknad' }), boble().getByRole('switch', { name: 'Hele dagen' })] })
      await lukk()
      await rolig()
    })
    await steg('status-3', async () => {
      await celle(onsdag).click()
      await side.mouse.move(1, 1)
      await bilde(side, 'status-3-slett', { utsnitt: [boble(), celle(onsdag)], ring: [boble().getByRole('button', { name: 'Flytt' }), boble().getByRole('button', { name: 'Slett' })] })
      await lukk()
    })
    await steg('status-6', async () => {
      await celle(tirsdag).click()
      await boble().getByRole('button', { name: 'Møte', exact: true }).click()
      await rolig()
      // Valget lagres med en gang; står ikke boblen fremdeles, åpnes den igjen for spørsmålet.
      const vaktvalg = side.locator('.statusboble__vaktvalg')
      if (!(await vaktvalg.isVisible())) await celle(tirsdag).click()
      await vaktvalg.waitFor({ timeout: 10_000 })
      await side.mouse.move(1, 1)
      await bilde(side, 'status-6-mote', { utsnitt: [boble(), celle(tirsdag)], ring: [vaktvalg] })
      await lukk()
    })
    await steg('status-7', async () => {
      // Forskning ved siden av møtet (flere statuser samme dag, #1028). Ikke Hjemmekontor: den ville gått
      // sammen med onsdagens til en periode, og gjentakelsen på onsdagen gjelder én dag.
      await celle(tirsdag).click()
      await innen(5_000, 'statusmenyen', () => boble().isVisible())
      const dagens = boble().getByRole('group', { name: 'Statusene denne dagen' })
      await dagens.getByRole('button', { name: 'Legg til status' }).click()
      await vent(400)
      await side.mouse.move(1, 1)
      await bilde(side, 'status-7-flere', { utsnitt: [boble(), celle(tirsdag)], ring: [dagens] })
      await boble().getByRole('button', { name: 'Forskning', exact: true }).click()
      await rolig()
      await lukk()
    })
    await steg('status-4', async () => {
      await velgVisning('Måned')
      const datoen = side.locator(`.maned__dag[data-mal-dato="${torsdag}"]`)
      // Pekeren øverst i dagen, ikke over en pille med forklaringsboble.
      await datoen.hover({ position: { x: 8, y: 8 } })
      await bilde(side, 'status-4-pluss', { ring: [datoen.getByRole('button', { name: /^Legg til status/ })] })
      await velgVisning('Uke')
    })
    await steg('status-5', async () => {
      await tilUka(uka)
      await knapp('Velg flere').click()
      const ferie = FERIEN.map((d) => addDays(uka, d))
      await celle(ferie[0]!).click()
      await celle(ferie.at(-1)!).click({ modifiers: ['Shift'] })
      await side.evaluate(() => window.scrollTo(0, 0))
      const linje = side.getByRole('region', { name: 'Flervalg' })
      await bilde(side, 'status-5-flere', { ring: [knapp('Velg flere'), linje] })
      await linje.getByRole('button', { name: 'Sett status' }).click()
      await side.getByRole('button', { name: 'Ønske om fri', exact: true }).last().click()
      await rolig()
      await linje.getByRole('button', { name: 'Avslutt' }).click()
      await rolig()
      await side.mouse.move(1, 1)
      await bilde(side, 'ferie-1-onske', { ring: [ferie.map(celle)] })
    })

    // ── Del 4c: ferie ─────────────────────────────────────────────────
    await steg('ferie', async () => {
      // Den ferieansvarlige godkjenner ønsket om fri fra flervalget.
      godkjennOnsket(s, lab, addDays(uka, FERIEN[0]))
      await til('#/')
      const beskjed = side.getByRole('region', { name: 'Svar på ferieønsker' })
      await beskjed.waitFor({ timeout: 20_000 })
      await bilde(side, 'ferie-2-beskjed', { utsnitt: [beskjed], ring: [beskjed] })
      await beskjed.getByRole('button', { name: /^Lukk/ }).click()
      await rolig()
      await tilUka(uka)
      await side.mouse.move(1, 1)
      await bilde(side, 'ferie-3-godkjent', { ring: [FERIEN.map((d) => celle(addDays(uka, d)))] })
    })

    await steg('aktivitet-1', async () => {
      await til('#/personal/aktiviteter')
      await knapp('Ny aktivitet').click()
      const vindu = side.getByRole('dialog', { name: 'Ny aktivitet' })
      await vindu.getByLabel('Tittel').fill('Lesegruppe')
      await vindu.getByLabel('Dato', { exact: true }).fill(torsdag)
      await vindu.getByLabel('Tittel').focus()
      await bilde(side, 'aktivitet-1-ny', { utsnitt: [vindu], ring: [vindu.getByRole('button', { name: 'Lagre' })] })
      await bilde(side, 'gjentakelse-6-aktivitet', { utsnitt: [vindu], ring: [vindu.getByLabel(/Gjenta/).first()] })
      await vindu.getByRole('button', { name: 'Lagre' }).click()
      await rolig()
    })
    await steg('aktivitet-2', async () => {
      // En kollegas aktivitet åpnes bare til lesing, din egen til redigering.
      await tilUka(uka)
      await side.locator('.kalakt').getByText('Fagmøte').first().click()
      await bilde(side, 'aktivitet-2-kalender')
      await lukk()
      await side.locator('.kalakt').getByText('Lesegruppe').first().click()
      const vindu = side.getByRole('dialog', { name: 'Endre aktivitet' })
      await bilde(side, 'aktivitet-3-endre', { ring: [vindu.getByRole('button', { name: 'Lagre' }), vindu.getByRole('button', { name: 'Slett' })] })
      await lukk()
    })

    // ── Del 4: gjentakelser ───────────────────────────────────────────
    await steg('gjentakelse-1', async () => {
      await tilUka(uka)
      await celle(onsdag).click()
      const gjenta = boble().getByRole('combobox').first()
      await gjenta.selectOption({ label: 'Hver uke på onsdag' })
      await rolig()
      await bilde(side, 'gjentakelse-1-velg', { utsnitt: [boble(), celle(onsdag)], ring: [gjenta] })
      await lukk()
      // Bare Testo i månedsvisningen, så alle onsdagene får plass.
      await side.getByText('Gjentakelsen er lagret.').waitFor({ state: 'hidden', timeout: 20_000 })
      await velgVisning('Måned')
      const medarbeidere = knapp(/medarbeider/i)
      await medarbeidere.click()
      await knapp('Skjul alle').click()
      await meny().getByRole('checkbox', { name: DEG.navn.join(' ') }).check()
      await lukk()
      await rolig()
      const dag = (d: number) => side.locator(`.maned__dag[data-mal-dato="${addDays(onsdag, d)}"]`)
      const onsdager = [0, 7, 14].map(dag)
      // Måneden med den siste onsdagen; eksempeluka er valgt så den også viser de to første.
      for (let i = 0; i < 2 && !(await dag(14).count()); i++) await knapp('Neste').click()
      await rolig()
      await dag(18).scrollIntoViewIfNeeded()
      await side.mouse.move(1, 1)
      // Ukene med onsdagene, fra mandag til søndag: under toppfeltet.
      await bilde(side, 'gjentakelse-2-serien', { utsnitt: [dag(-2), dag(18)], ring: onsdager })
      await medarbeidere.click()
      await knapp('Vis alle').click()
      await lukk()
      await velgVisning('Uke')
    })
    await steg('gjentakelse-3', async () => {
      await tilUka(addDays(uka, 7))
      await celle(addDays(onsdag, 7)).click()
      await boble().getByRole('button', { name: 'Forskning', exact: true }).click()
      await vent(600)
      await bilde(side, 'gjentakelse-3-omfang')
      await side.getByRole('dialog', { name: 'Endre gjentakelse' }).getByRole('button', { name: 'Avbryt' }).click()
      await lukk()
    })
    await steg('gjentakelse-4', async () => {
      await knapp('Gjentakelser').click()
      await bilde(side, 'gjentakelse-4-liste', { utsnitt: [side.getByRole('dialog').last(), knapp('Gjentakelser')] })
      await lukk()
    })
    await steg('gjentakelse-5', async () => {
      await celle(addDays(onsdag, 7)).click()
      await boble().getByRole('combobox').first().selectOption({ label: 'Gjentas ikke' })
      await vent(600)
      await bilde(side, 'gjentakelse-5-stopp')
      await lukk()
    })

    // ── Del 4b: perioder ──────────────────────────────────────────────
    // Etter gjentakelsene, så den ukentlige onsdagen ikke krysser perioden.
    const periodecellene = () => [0, 1, 2, 3, 4, 5].map((d) => celle(addDays(perioden.fra, d)))
    await steg('periode-1', async () => {
      await tilUka(addDays(uka, 7))
      await celle(perioden.fra).click()
      await innen(5_000, 'statusmenyen', () => boble().isVisible())
      await boble().locator('.trinnbryter').getByText('Periode', { exact: true }).click()
      await boble().getByLabel('Til og med').fill(perioden.til)
      await boble().getByRole('button', { name: perioden.status, exact: true }).click()
      const lagre = boble().getByRole('button', { name: 'Lagre periode' })
      // Datoene øverst i menyen; lagringen står fast i foten.
      const datoene = boble().locator('.periode__datoer').first()
      await datoene.evaluate((el: Element) => el.scrollIntoView({ block: 'center' }))
      await bilde(side, 'periode-1-ny', { utsnitt: [boble(), celle(perioden.fra)], ring: [datoene, lagre] })
      await lagre.click()
      await rolig()
    })
    await steg('periode-2', async () => {
      await tilUka(addDays(uka, 7))
      await side.mouse.move(1, 1)
      await bilde(side, 'periode-2-stripe', { ring: [periodecellene().slice(0, 4)] })
    })
    await steg('periode-3', async () => {
      // Et høyere vindu, så hele boblen for perioden får plass uten å rulle.
      await side.setViewportSize({ width: PC.viewport.width, height: 1200 })
      try {
        await celle(addDays(perioden.fra, 1)).click()
        await innen(5_000, 'statusmenyen', () => boble().isVisible())
        const hele = boble().getByRole('button', { name: 'Hele perioden' })
        await hele.waitFor({ timeout: 5_000 })
        await bilde(side, 'periode-3-hva', { utsnitt: [boble(), celle(addDays(perioden.fra, 1))], ring: [hele, boble().getByRole('button', { name: 'Bare denne dagen' })] })
        await hele.click()
        await vent(400)
        const fjern = boble().getByRole('button', { name: /^Fjern/ }).first()
        const flytt = boble().getByRole('button', { name: 'Flytt' })
        // Fra verktøyene til datoene; statuslista under er vist i steget før.
        const utsnitt = [celle(addDays(perioden.fra, 1)), flytt, boble().getByRole('button', { name: 'Slett' }), boble().locator('.periode__datoer').first()]
        await bilde(side, 'periode-4-hele', { utsnitt, ring: [flytt, fjern] })
        await lukk()
      } finally {
        await side.setViewportSize(PC.viewport)
      }
    })
    await steg('periode-5', async () => {
      await velgVisning('Tidslinje')
      await celle(perioden.til).scrollIntoViewIfNeeded()
      await side.mouse.move(1, 1)
      await bilde(side, 'periode-5-tidslinje', { utsnitt: [side.locator('main').first(), side.locator('.tidslinje__ramme')], ring: [periodecellene()] })
      await velgVisning('Uke')
    })

    // ── Del 5: kalenderabonnementet ───────────────────────────────────
    await steg('abonnement', async () => {
      await tilKalenderen()
      const abonner = knapp('Abonner på kalender')
      await abonner.waitFor({ timeout: 20_000 })
      await bilde(side, 'abonnement-1-knapp', { utsnitt: [filtre(), abonner], ring: [abonner] })
      await abonner.click()
      const vindu = side.getByRole('dialog', { name: 'Abonner på kalender' })
      await vindu.getByRole('checkbox', { name: 'Mine vakter' }).waitFor({ timeout: 10_000 })
      await vindu.getByText('Tilpass statuser').click()
      await vent(400)
      await bilde(side, 'abonnement-2-valg')
      await vindu.getByText('Tilpass statuser').click()
      await vindu.getByRole('button', { name: 'Opprett abonnement' }).click()
      const lenke = vindu.getByRole('textbox', { name: 'Din personlige lenke' })
      await lenke.waitFor({ timeout: 10_000 })
      await lenke.scrollIntoViewIfNeeded()
      // Bildet viser en lenke på den publiserte adressen, uten nøkkelen fra testmiljøet.
      await lenke.evaluate((el: HTMLInputElement) => {
        el.value = 'https://nanomol.no/api/kalender/••••••••••••.ics'
      })
      await bilde(side, 'abonnement-3-lenke', { ring: [vindu.getByRole('button', { name: 'Kopier' })] })
      await lukk()
    })

    // ── Del 6: varsler ────────────────────────────────────────────────
    await steg('varsler', async () => {
      await til('#/personal/min-plan')
      const overskrift = side.getByRole('heading', { name: 'Varsler på denne enheten' })
      await overskrift.scrollIntoViewIfNeeded()
      await bilde(side, 'varsler-1-mine', { ring: [overskrift] })
      const endringer = side.getByRole('switch', { name: /Varsle meg om endringer/ })
      await slaPa(endringer)
      await bilde(side, 'varsler-2-endringer', { ring: [endringer] })
      const paaminnelser = side.getByRole('switch', { name: /Send meg påminnelser/ })
      await slaPa(paaminnelser)
      await vent(800)
      await bilde(side, 'varsler-3-paaminnelser')
    })

    // ── Del 7: forsiden ───────────────────────────────────────────────
    await steg('forside', async () => {
      await til('#/')
      await knapp('Gå til kalenderen').waitFor({ timeout: 20_000 })
      const piler = side.getByRole('button', { name: /Forrige dag|Neste dag/ })
      await fram(piler.last(), tilHverdag)
      await bilde(side, 'forside-1-dagen', { utsnitt: [dagenIDag()], ring: [piler.first(), piler.last()] })
      const uken = side.getByRole('region', { name: 'Ukens aktiviteter' })
      await uken.locator('.agenda').first().waitFor({ timeout: 20_000 })
      await uken.scrollIntoViewIfNeeded()
      // I en helg er det meste av uka passert; da vises neste uke.
      if (tilHverdag > 0 && new Date(`${lab.iDag}T12:00:00Z`).getUTCDay() % 6 === 0) await fram(uken.getByRole('button', { name: 'Neste uke' }), 1)
      await bilde(side, 'forside-1b-uken', { utsnitt: [uken], ring: [uken.getByRole('button', { name: 'Neste uke' })] })
      // Pekeren over «Ukens aktiviteter»: ⋯ og × kommer fram (#978).
      const kortet = (id: string) => side.locator(`[data-dnd-id="${id}"]`)
      const vakter = kortet('personal_ukens_aktiviteter')
      await vakter.scrollIntoViewIfNeeded()
      await vakter.hover()
      await vent(400)
      await bilde(side, 'forside-2-flytt', { utsnitt: [vakter], kant: 60, ring: [vakter.locator('.draghandtak'), vakter.locator('.forside__lukk')] })
      for (const navn of ['Mine grupper', 'Oppdaterte fagsider']) {
        const lukk = side.getByRole('button', { name: `Ta bort ${navn} fra forsiden` })
        if (await lukk.count()) await lukk.click({ force: true })
      }
      const leggTil = knapp('Legg til panel')
      await leggTil.scrollIntoViewIfNeeded()
      await leggTil.click()
      const meny = side.getByRole('group', { name: 'Legg til panel' })
      const moter = meny.getByRole('button', { name: 'Dagens møter' })
      await moter.waitFor()
      await bilde(side, 'forside-3-legg-til', { utsnitt: [leggTil, meny], kant: 40, ring: [leggTil, moter] })
      await moter.click()
      await rolig()
      const panel = (navn: string) => side.locator('section').filter({ has: side.getByRole('heading', { name: navn }) }).last()
      await panel('Dagens møter').scrollIntoViewIfNeeded()
      // Utsnittet: panelene rundt og det nye panelet nederst i den korteste kolonnen.
      await bilde(side, 'forside-4-resultat', { utsnitt: [panel('Ukens aktiviteter'), panel('Dagens møter')], ring: [panel('Dagens møter')] })
    })

    if (feilet.length) throw new Error(`Stegene feilet: ${feilet.join(', ')}`)
    const mangler = bildene().filter((b) => !tatt.has(b))
    if (mangler.length) throw new Error(`Bildene ble ikke tatt: ${mangler.join(', ')}`)
    const pdf = join(MAPPE, 'kalenderguide.pdf')
    await lagGuidePdf(await miljo.tomside(), GUIDE, MAPPE, pdf)
    logg(`PDF: ${pdf}`)
  } finally {
    await miljo.avslutt()
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
process.exit(0)
