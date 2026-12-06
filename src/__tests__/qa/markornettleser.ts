/**
 * Nettleserkontrollen av oppmerksomhetsmarkørene i hovedmenyen (Issue #738;
 * `docs/navigasjon.md`, «Markørene») i det lokale testmiljøet
 * (docs/qa-testmiljo.md). Den vanlige, syntetiske brukeren `qa-markor-mia`
 * får en ny idékommentar (usett) og en gruppeinvitasjon (oppfølging), hver for
 * seg og samtidig, ser og håndterer dem, og åpner menyen på et undernivå.
 * Systemarkitekten `qa-admin` har i tillegg det som bør ses over i
 * administrasjonen. På PC og mobil (også 320 px), i lyst og mørkt tema.
 *
 * Kontrollen ser på de tegnede markørene (størrelse, farge og form i
 * nettleseren), ikke bare at de finnes i siden, og tar skjermbilder:
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/markornettleser.ts
 */
import { randomBytes } from 'node:crypto'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { arkiverTidligereGrupper, innen, klient, krev, lagKontroll, rpc, vent, type Side } from './kontroll'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('markorer')
const PREFIKS = 'Syntetisk markør '

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const miaPassord = randomBytes(18).toString('base64url')
const miaId = await sikreTestkonto(s, 'qa-markor-mia', miaPassord, ['Mia', 'Markørsen'])
const miljo = await apneTestmiljo()

/** Riktekst med ett avsnitt. */
const avsnitt = (tekst: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })

/** Alle idéene er sett av Mia nå, så bare det kontrollen lager, er nytt. */
const allesett = () =>
  lokalSql(
    s,
    `insert into public.idebesok (ide_id, bruker_id, sett_kl) select id, '${miaId}', now() from public.ideer
     on conflict (bruker_id, ide_id) do update set sett_kl = excluded.sett_kl`,
  )

/** Hvordan en markør faktisk er tegnet: synlig størrelse, fargen og formen (prikk eller utropstegn). */
interface Tegnet {
  art: string
  bredde: number
  hoyde: number
  farge: string
  utropstegn: boolean
  synlig: boolean
}
const tegnet = (rot: Side): Promise<Tegnet[]> =>
  rot.locator('.markor').evaluateAll((alle: HTMLElement[]) =>
    alle.map((m) => {
      const r = m.getBoundingClientRect()
      const st = getComputedStyle(m)
      return {
        art: m.dataset.art ?? '',
        bredde: Math.round(r.width * 10) / 10,
        hoyde: Math.round(r.height * 10) / 10,
        farge: st.backgroundColor,
        utropstegn: m.querySelector('svg path') !== null,
        synlig: st.visibility === 'visible' && Number(st.opacity) > 0 && r.width > 0 && st.backgroundColor !== 'rgba(0, 0, 0, 0)',
      }
    }),
  )
/** Verdien til et token i temaet siden står i, som fargen nettleseren regner ut. */
const token = (side: Side, navn: string): Promise<string> =>
  side.evaluate((n: string) => {
    const el = document.createElement('span')
    el.style.backgroundColor = `var(${n})`
    document.body.append(el)
    const farge = getComputedStyle(el).backgroundColor
    el.remove()
    return farge
  }, navn)

/** Krever at markørene i `rot` er tegnet som de to formene, i sine farger. */
async function krevTegnet(side: Side, rot: Side, arter: string[]): Promise<string> {
  // Animasjonen inn er over.
  await vent(400)
  const t = await tegnet(rot)
  krev(t.map((m) => m.art).join(',') === arter.join(','), `artene ${t.map((m) => m.art).join(',')} ≠ ${arter.join(',')}`)
  const aksent = await token(side, '--aksent')
  const oppfolging = await token(side, '--oppfolging')
  for (const m of t) {
    krev(m.synlig, `${m.art} er ikke tegnet: ${JSON.stringify(m)}`)
    krev(m.bredde >= 7 && Math.abs(m.bredde - m.hoyde) < 0.5, `${m.art} har ikke riktig størrelse: ${m.bredde}×${m.hoyde}`)
    if (m.art === 'usett') krev(m.farge === aksent && !m.utropstegn, `usett: ${m.farge} (aksent ${aksent}), utropstegn ${m.utropstegn}`)
    else krev(m.farge === oppfolging && m.utropstegn && m.bredde > 12, `oppfølging: ${m.farge} (${oppfolging}), utropstegn ${m.utropstegn}, ${m.bredde} px`)
  }
  return t.map((m) => `${m.art} ${m.bredde}px`).join(', ')
}

const knappen = (side: Side) => side.locator('button.menyknapp')
// Panelet er skjult for tilgjengelighetstreet mens menyen er lukket, så det finnes med klassen.
const meny = (side: Side) => side.locator('nav.sidemeny')
const apenMeny = async (side: Side) => (await meny(side).getAttribute('data-apen')) === 'ja'
const nivaet = (side: Side): Promise<string> => side.locator('nav.sidemeny .sidemeny__tittel').innerText()
/** Linjene under et menyvalg, slik de står synlig i siden (uten skjermlesertekstene). */
const linjene = (valg: Side): Promise<string[]> => valg.locator('.markorlinje__tekst > [aria-hidden="true"]').allInnerTexts()

async function apne(side: Side) {
  for (let forsok = 0; forsok < 3 && !(await apenMeny(side)); forsok++) {
    await side.keyboard.press('Control+m')
    await innen(1_000, 'menyen åpen', () => apenMeny(side)).catch(() => undefined)
  }
  krev(await apenMeny(side), 'menyen åpnet seg ikke')
  await vent(350)
}
async function lukk(side: Side) {
  if (await apenMeny(side)) await side.keyboard.press('Escape')
  await innen(2_000, 'menyen lukket', async () => !(await apenMeny(side)))
}
/** Til hovedmenyen, og derfra ned gjennom undermenyene med disse navnene. */
async function gaaTil(side: Side, ...navn: string[]) {
  for (const etikett of ['Til hovedmenyen', /^Tilbake til/]) {
    const knapp = meny(side).getByRole('button', { name: etikett })
    if (await knapp.count()) await knapp.first().click()
  }
  for (const n of navn) {
    await meny(side).getByRole('button', { name: new RegExp(`^${n}`) }).first().click()
    await innen(3_000, `nivået ${n}`, async () => (await nivaet(side)) === n)
  }
  await vent(350)
}
/** Laster siden på nytt og venter til menyknappen sier `etikett`. Markørene står før noe annet er åpnet. */
async function lastPaNytt(side: Side, etikett: RegExp | string) {
  await side.reload()
  await knappen(side).waitFor({ timeout: 30_000 })
  await innen(20_000, `menyknappen «${etikett}»`, async () => {
    const naa: string = (await knappen(side).getAttribute('aria-label')) ?? ''
    return typeof etikett === 'string' ? naa === etikett : etikett.test(naa)
  })
}
/** Temaet etter systemet, som nye brukere følger; overgangene i fargene er over før neste bilde. */
async function tema(side: Side, t: 'lyst' | 'moerkt') {
  await side.emulateMedia({ colorScheme: t === 'moerkt' ? 'dark' : 'light' })
  await vent(450)
}

let ide = ''
let gruppe = ''
try {
  const admin = await klient(s, 'qa-admin', adminpassord)
  await arkiverTidligereGrupper(admin, PREFIKS)
  // Invitasjoner Mia har fra tidligere kjøringer, avslås, og idéene merkes sett.
  const mia = await klient(s, 'qa-markor-mia', miaPassord)
  const { invitasjoner } = await rpc<{ invitasjoner: { gruppe: { id: string } }[] }>(mia, 'mine_grupper')
  for (const i of invitasjoner) await rpc(mia, 'svar_paa_gruppeinvitasjon', { gruppe: i.gruppe.id, godta: false })
  allesett()

  const pc: Side = paa(await miljo.brukerside('qa-markor-mia', miaPassord, { viewport: { width: 1440, height: 900 } }))
  await pc.goto(`${miljo.url}/#/`)
  await knappen(pc).waitFor({ timeout: 30_000 })

  await punkt('M1 ingenting venter: rent menyikon med tre like streker, ingen markører i menyen', async () => {
    await lastPaNytt(pc, 'Vis menyen')
    await vent(1_500)
    krev((await knappen(pc).getAttribute('aria-label')) === 'Vis menyen', 'knappen har en markør')
    const streker: string = await knappen(pc).locator('svg path').first().getAttribute('d')
    krev(streker === 'M4 7h16M4 12h16M4 17h16', `menyikonet: ${streker}`)
    krev((await knappen(pc).locator('circle').count()) === 0, 'prikken i menyikonet er der fortsatt')
    krev((await knappen(pc).locator('.markor').count()) === 0, 'markør på knappen')
    await bilde(pc, '01-ingenting-knapp-pc')
    await apne(pc)
    krev((await meny(pc).locator('.markor, .markorlinje').count()) === 0, 'markører i menyen')
    await bilde(pc, '02-ingenting-meny-pc')
    await lukk(pc)
  })

  await punkt('M2 bare usett: en ny kommentar gir prikken på knappen før Idéer er åpnet, og linja ved Apputvikling', async () => {
    ide = (
      await admin.from('ideer').insert({ kategori: 'funksjonalitet', tittel: `${PREFIKS}idé ${Date.now()}`, tekst: avsnitt('Syntetisk idé.') }).select('id').single()
    ).data!.id
    await admin.from('idekommentarer').insert({ ide_id: ide, forelder_id: null, tekst: avsnitt('Syntetisk kommentar.') }).throwOnError()
    await lastPaNytt(pc, 'Vis menyen. Nytt: Nye kommentarer på én idé.')
    // Idéene er ikke åpnet i denne økten, og markørenes stiler står i stilarket
    // siden lastet ved oppstart (ikke i et som hentes med en funksjon senere).
    const stilark: { forst: string[]; markorer: string[] } = await pc.evaluate(async () => {
      const html = await (await fetch(location.pathname)).text()
      const forst = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => new URL(m[1]!, location.href).href)
      const markorer = [...document.styleSheets]
        .filter((ss) => [...ss.cssRules].some((r) => r.cssText.includes('.hjornemarkorer')))
        .map((ss) => ss.href ?? 'innebygd')
      return { forst, markorer }
    })
    krev(stilark.markorer.length > 0 && stilark.markorer.every((h) => stilark.forst.includes(h)), `markørenes stilark: ${stilark.markorer.join(', ')}; ved oppstart: ${stilark.forst.join(', ')}`)
    const tegning = await krevTegnet(pc, knappen(pc), ['usett'])
    await bilde(pc, '03-usett-knapp-pc')
    await apne(pc)
    const app = meny(pc).getByRole('button', { name: /^Apputvikling/ })
    const linjer = await linjene(app)
    krev(linjer.join('|') === 'Nye kommentarer på én idé', `Apputvikling: ${linjer.join(' | ')}`)
    await krevTegnet(pc, app, ['usett'])
    await bilde(pc, '04-usett-meny-pc')
    await gaaTil(pc, 'Apputvikling')
    krev((await linjene(meny(pc).getByRole('button', { name: /^Idéer for appen/ }))).join('|') === 'Nye kommentarer på én idé', 'linja ved Idéer for appen')
    await bilde(pc, '05-usett-apputvikling-pc')
    await gaaTil(pc)
    await lukk(pc)
    return `knappen: ${tegning}; stilene fra oppstartens stilark (${stilark.markorer.map((h) => h.split('/').pop()).join(', ')})`
  })

  await punkt('M3 begge samtidig: en invitasjon som venter på svar, i en annen gren, også i mørkt tema og på mobil', async () => {
    gruppe = await rpc<string>(admin, 'opprett_gruppe', { navn: `${PREFIKS}gruppe ${new Date().toISOString().slice(11, 19)}`, beskrivelse: 'Nettleserkontroll (syntetisk).', fagmiljo: null })
    await rpc(admin, 'inviter_til_gruppe', { gruppe, brukernavn: 'qa-markor-mia' })
    await lastPaNytt(pc, 'Vis menyen. Krever oppfølging: 1 invitasjon venter på svar. Nytt: Nye kommentarer på én idé.')
    const tegning = await krevTegnet(pc, knappen(pc), ['oppfolging', 'usett'])
    await bilde(pc, '06-begge-knapp-pc')
    await apne(pc)
    const grupper = meny(pc).getByRole('link', { name: /^Grupper/ })
    krev((await linjene(grupper)).join('|') === '1 invitasjon venter på svar', `Grupper: ${(await linjene(grupper)).join(' | ')}`)
    await krevTegnet(pc, grupper, ['oppfolging'])
    // Fag og de andre uten noe som venter, er like rene som før.
    krev((await meny(pc).getByRole('button', { name: /^Fag/ }).locator('.markorlinje').count()) === 0, 'linje ved Fag')
    await bilde(pc, '07-begge-meny-pc')
    // Tastaturet: fokus på et valg med en linje.
    await pc.keyboard.press('ArrowDown')
    for (let i = 0; i < 8 && !(await grupper.evaluate((e: HTMLElement) => e === document.activeElement)); i++) await pc.keyboard.press('ArrowDown')
    krev(await grupper.evaluate((e: HTMLElement) => e === document.activeElement), 'piltastene nådde ikke Grupper')
    await bilde(pc, '08-begge-fokus-pc')
    await tema(pc, 'moerkt')
    await krevTegnet(pc, meny(pc), ['oppfolging', 'usett'])
    await bilde(pc, '09-begge-meny-pc-moerkt')
    await lukk(pc)
    await krevTegnet(pc, knappen(pc), ['oppfolging', 'usett'])
    await bilde(pc, '10-begge-knapp-pc-moerkt')
    await tema(pc, 'lyst')
    return `knappen: ${tegning}`
  })

  await punkt('M4 undernivå: menyen åpnes igjen i Apputvikling, og «Tilbake» viser invitasjonen som venter andre steder', async () => {
    await apne(pc)
    await gaaTil(pc, 'Apputvikling')
    await lukk(pc)
    await apne(pc)
    krev((await nivaet(pc)) === 'Apputvikling', `menyen åpnet på ${await nivaet(pc)}`)
    const tilbake = meny(pc).getByRole('button', { name: /^Tilbake til hovedmenyen/ })
    const navn: string = await tilbake.getAttribute('aria-label')
    krev(navn === 'Tilbake til hovedmenyen. Andre steder i menyen: Krever oppfølging: 1 invitasjon venter på svar.', `Tilbake: ${navn}`)
    const tegning = await krevTegnet(pc, tilbake, ['oppfolging'])
    await bilde(pc, '11-undernivaa-pc')
    await tema(pc, 'moerkt')
    await bilde(pc, '12-undernivaa-pc-moerkt')
    await tema(pc, 'lyst')
    // Å åpne undermenyen merket ikke idéen som sett.
    krev(((await knappen(pc).getAttribute('aria-label')) ?? '').includes('Nytt: Nye kommentarer på én idé.'), 'undermenyen merket idéen som sett')
    return tegning
  })

  await punkt('M5 usett blir borte når idéen er sett; oppfølgingen står', async () => {
    await meny(pc).getByRole('button', { name: /^Idéer for appen/ }).click()
    const vindu = pc.getByRole('dialog').first()
    await vindu.getByText(`${PREFIKS}idé`, { exact: false }).first().click({ timeout: 20_000 })
    await innen(15_000, 'markøren for usett er borte fra knappen', async () => !((await knappen(pc).getAttribute('aria-label')) ?? '').includes('Nytt:'))
    await pc.keyboard.press('Escape')
    await vent(400)
    if (await vindu.isVisible().catch(() => false)) await pc.keyboard.press('Escape')
    await innen(15_000, 'bare invitasjonen igjen', async () => (await knappen(pc).getAttribute('aria-label')) === 'Vis menyen. Krever oppfølging: 1 invitasjon venter på svar.')
    const tegning = await krevTegnet(pc, knappen(pc), ['oppfolging'])
    await bilde(pc, '13-bare-oppfolging-knapp-pc')
    await apne(pc)
    await gaaTil(pc)
    await bilde(pc, '14-bare-oppfolging-meny-pc')
    await lukk(pc)
    return tegning
  })

  await punkt('M6 oppfølgingen blir borte når invitasjonen er besvart', async () => {
    await pc.goto(`${miljo.url}/#/grupper`)
    await pc.getByRole('button', { name: /^Godta invitasjonen til/ }).first().click({ timeout: 20_000 })
    await innen(15_000, 'ingen markører', async () => (await knappen(pc).getAttribute('aria-label')) === 'Vis menyen')
    krev((await knappen(pc).locator('.markor').count()) === 0, 'markør igjen på knappen')
    await bilde(pc, '15-handtert-pc')
  })

  await punkt('M7 mobil: begge artene på knappen og i menyen, også 320 px og mørkt tema', async () => {
    await rpc(admin, 'avslutt_gruppemedlemskap', { gruppe, bruker: miaId }).catch(() => undefined)
    const ny = await rpc<string>(admin, 'opprett_gruppe', { navn: `${PREFIKS}mobil ${Date.now()}`, beskrivelse: 'Nettleserkontroll (syntetisk).', fagmiljo: null })
    await rpc(admin, 'inviter_til_gruppe', { gruppe: ny, brukernavn: 'qa-markor-mia' })
    await admin.from('idekommentarer').insert({ ide_id: ide, forelder_id: null, tekst: avsnitt('Enda en syntetisk kommentar.') }).throwOnError()
    const mobil: Side = paa(await miljo.brukerside('qa-markor-mia', miaPassord, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }))
    await mobil.goto(`${miljo.url}/#/`)
    await knappen(mobil).waitFor({ timeout: 30_000 })
    await lastPaNytt(mobil, /Krever oppfølging: 1 invitasjon venter på svar\. Nytt: Nye kommentarer på én idé\.$/)
    await krevTegnet(mobil, knappen(mobil), ['oppfolging', 'usett'])
    await bilde(mobil, '16-begge-knapp-mobil')
    await knappen(mobil).tap()
    await innen(3_000, 'menyen åpen', () => apenMeny(mobil))
    await vent(400)
    await bilde(mobil, '17-begge-meny-mobil')
    await gaaTil(mobil, 'Apputvikling')
    await krevTegnet(mobil, meny(mobil).getByRole('button', { name: /^Tilbake til/ }), ['oppfolging'])
    await bilde(mobil, '18-undernivaa-mobil')
    await tema(mobil, 'moerkt')
    await bilde(mobil, '19-undernivaa-mobil-moerkt')
    await gaaTil(mobil)
    await bilde(mobil, '20-begge-meny-mobil-moerkt')
    await tema(mobil, 'lyst')
    await mobil.setViewportSize({ width: 320, height: 640 })
    await vent(400)
    // Ingenting stikker ut sidelengs på den smaleste telefonen.
    const ut: string[] = await mobil.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('nav.sidemeny .menyvalg, nav.sidemeny .markorlinje')]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5)
        .map((e) => e.textContent ?? ''),
    )
    krev(ut.length === 0, `stikker ut: ${ut.join(' | ')}`)
    await bilde(mobil, '21-begge-meny-320')
    await mobil.close()
  })

  await punkt('M8 systemarkitekten: oppfølging i Administrasjon og usett i Apputvikling, i flere grener samtidig', async () => {
    const sa: Side = paa(await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } }))
    // En kommentar fra Mia er ny for systemarkitekten.
    await mia.from('idekommentarer').insert({ ide_id: ide, forelder_id: null, tekst: avsnitt('Syntetisk svar.') }).throwOnError()
    await sa.goto(`${miljo.url}/#/`)
    await knappen(sa).waitFor({ timeout: 30_000 })
    // Administrasjonens sjekk venter til appen er ledig.
    await innen(30_000, 'begge artene på knappen', async () => /Krever oppfølging: .+ Nytt: /.test((await knappen(sa).getAttribute('aria-label')) ?? ''))
    const etikett: string = await knappen(sa).getAttribute('aria-label')
    await krevTegnet(sa, knappen(sa), ['oppfolging', 'usett'])
    await apne(sa)
    await gaaTil(sa)
    const admin_ = await linjene(meny(sa).getByRole('button', { name: /^Administrasjon/ }))
    const app = await linjene(meny(sa).getByRole('button', { name: /^Apputvikling/ }))
    krev(admin_.length === 1 && app.join('|').includes('Nye kommentarer'), `Administrasjon: ${admin_.join(' | ')}; Apputvikling: ${app.join(' | ')}`)
    await bilde(sa, '22-systemarkitekt-meny-pc')
    await gaaTil(sa, 'Administrasjon')
    await bilde(sa, '23-administrasjon-pc')
    await tema(sa, 'moerkt')
    await bilde(sa, '24-administrasjon-pc-moerkt')
    await sa.close()
    return `${etikett} | Administrasjon: ${admin_.join(' | ')}`
  })
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt().catch(() => undefined)
}
rapport()
