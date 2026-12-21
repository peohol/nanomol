/**
 * Nettleserkontrollen av fanen Ferie (#1041, etappe B #1043; docs/personal.md
 * §6.6, docs/personal-design.md «Ferie») i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse. Sandkasse får ferieplanleggingen med migrasjonen
 * `personal_ferie_utproving`, som i produksjonen.
 *
 * - FE1 lokal administrator utpeker en ferieansvarlig i Medarbeidere; fanen
 *   Ferie står bare for den ferieansvarlige («Vis som»).
 * - FE2 lista viser ønskene gruppert på medarbeider; vurderingene lagres med
 *   en gang og står i databasen.
 * - FE3 bekreftelsen: dialogen lister delene; «Bekreft og varsle» gjør det
 *   godkjente ønsket til Ferie og fjerner det avviste.
 * - FE4 mobil, mørkt: lista med vurderingene, og tidslinjen (#1047), som
 *   ruller for seg uten å gjøre siden bredere.
 * - FE5 kalenderen (#1044): haken på den godkjente ferien i uka og måneden,
 *   og «Godkjent av leder» med hvem og når for medarbeideren selv.
 * - FE6 den avviste medarbeideren ser sitt eget avslag, også etter at dagen
 *   har fått en annen status, og fjerner markeringen; en kollega ser det
 *   ikke.
 * - FE7 sletting av en godkjent feriedag spør «Endre godkjent ferie?»;
 *   «Avbryt» endrer ingenting, bekreftet blir dagen slettet og saken laget.
 * - FE8 bannerne på forsiden (#1045): den godkjente ser «Ferieønsket ditt
 *   (datoene) er godkjent.» og lukker det med × (kvittert, også etter ny
 *   lasting); den avviste ser «Ferieønsket ditt (datoene) er avvist.»
 *   (#1160), og «Vis i kalenderen» åpner
 *   dagen. Banneret er borte når markeringen er fjernet (FE6).
 * - FE9 Endringer (#1046): saken etter FE7 med antallet på underfanen;
 *   «Gjenopprett» legger ferien inn igjen, og saken er avklart.
 * - FE10 Arkiv: vedtakene; avslaget omgjøres til godkjent på den ledige
 *   dagen, mens dagen med en annen status (FE6) ikke røres.
 * - FE11 bemanningen (#1047): «Sårbare perioder» med dagen der den første
 *   stillingsgruppen har to til stede; tidslinjen med ønsket, og en
 *   godkjenning der gjør dagen svært sårbar.
 * - FE13 «Del opp ønsket» (#1048) i «…»-menyen: dialogen, og én vurdering
 *   per del, lagret i databasen.
 * - FE12 den vanlige kalenderen: bemanningen ved datoen i uka, regnet bare av
 *   registreringene (ønsket er «Ønske om fri», ikke til stede).
 * - FE11b fanen Regler: ferieplanleggingen og stillingsgruppene med tersklene,
 *   som den lokale administratoren kan endre.
 * - FE14 kontrasten i vurderingsbryteren (#1065): hvert ikon, valgt og ikke
 *   valgt, i lyst og mørkt tema, på PC og mobil, har minst 4,5:1 mot flaten
 *   det står på og mot sirkelen det tegnes i, målt i skjermbildet.
 * - FE15 månedsnavnene i ferietidslinjen (#1065): rullet sidelengs står hvert
 *   navn innenfor sin egen måned, så de aldri legger seg oppå hverandre, på PC
 *   og mobil.
 * - FE16 tidslinjen (#1229) slutter ved den siste ønskedagen, også med et
 *   ønske over et år senere (det står under, og «Vis dem» viser det), merkene
 *   langs rullefeltet når helt ut, og et trykk på det siste ruller til ønsket;
 *   lyst og mørkt tema.
 *
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalferie.ts
 */
import { datospenn } from '@delt/personal/forlop'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, GRUNN, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_ferie_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { id } = k
const { I_DAG, dag, NAVN, rydd, registrer, tilVisning, apneBoble } = periodehjelp(s, sandkasse, k, adminId)
const { celle, boble, lukkBoble } = k
const ANSVARLIG = NAVN.alma

/** Vurderingene, vedtakene og utpekingene i Sandkasse tas bort, så kontrollen starter og slutter likt. */
const ryddFerie = () =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
     delete from personal.ferievurderinger where fagmiljo_id = '${sandkasse}';
     delete from personal.feriegodkjenninger where fagmiljo_id = '${sandkasse}';
     delete from personal.ferieavslag where fagmiljo_id = '${sandkasse}';
     delete from personal.feriebeskjeder where fagmiljo_id = '${sandkasse}';
     delete from personal.feriesaker where fagmiljo_id = '${sandkasse}';
     delete from personal.ferievedtak where fagmiljo_id = '${sandkasse}';
     delete from personal.feriebekreftelser where fagmiljo_id = '${sandkasse}';
     delete from personal.ferieansvarlige where fagmiljo_id = '${sandkasse}';
     commit;`,
  )
const visSom = (navn: string) =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     insert into personal.vis_som (bruker_id, fagmiljo_id, rolle, medarbeider_id) values ('${adminId}', '${sandkasse}', 'reader', '${id(navn)}')
     on conflict (bruker_id, fagmiljo_id) do update set rolle = excluded.rolle, medarbeider_id = excluded.medarbeider_id, endret_kl = now();
     commit;`,
  )
/** Tilbake til seg selv (lokal administrator), uten «Vis som». */
const somSegSelv = () =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     delete from personal.vis_som where bruker_id = '${adminId}' and fagmiljo_id = '${sandkasse}';
     commit;`,
  )
const statuser = (navn: string, fra: string, til: string) =>
  lokalSql(s, `select coalesce(string_agg(status_id, ',' order by dato), '') from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato between '${fra}' and '${til}'`)
const vurderinger = () =>
  lokalSql(s, `select coalesce(string_agg(deler->0->>'vurdering', ',' order by fra), '') from personal.ferievurderinger where fagmiljo_id = '${sandkasse}'`)

rydd()
ryddFerie()
// Ida ønsker fri mandag–onsdag, Jonas torsdag–fredag samme uke.
for (const n of [0, 1, 2]) registrer(NAVN.ida, dag(n), 'onske-fri')
for (const n of [3, 4]) registrer(NAVN.jonas, dag(n), 'onske-fri', 'Familiebesøk')
logg(`Sandkasse ${sandkasse}, ønskene fra ${dag(0)}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
/** Laster siden på nytt på adressen, så et nytt «Vis som» gjelder. */
async function til(side: Side, adresse: string) {
  await side.goto('about:blank')
  await side.goto(`${miljo.url}/${adresse}`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
}
const underfane = (side: Side, navn: RegExp) => side.getByRole('tablist', { name: 'Ferie' }).getByRole('tab', { name: navn })
const fane = (side: Side) => side.locator('nav.kalenderfaner').getByRole('link', { name: 'Ferie' })
/** Vurderingen av et ønske om fri (utvalget Begge viser også ferie uten ledergodkjenning, #1229). */
const bryter = (side: Side, navn: string) => side.locator(".ferie__onske[data-art='onske'] .ferievurdering", { has: side.getByRole('slider', { name: new RegExp(`^Vurdering av ${navn}`) }) })
const velgVurdering = (side: Side, navn: string, valg: string) => bryter(side, navn).locator('.trinnbryter__valg', { hasText: valg }).click()
const trinn = (side: Side, etikett: string, valg: string) =>
  side.locator('.trinnbryter', { has: side.getByRole('slider', { name: etikett }) }).locator('.trinnbryter__valg', { hasText: valg }).click()
/** Kontrastforholdet mellom to farger (WCAG 2.x), fra 1 til 21. */
function kontrast(a: readonly number[], b: readonly number[]): number {
  const lys = (c: readonly number[]) =>
    c.slice(0, 3).reduce((sum, v, i) => {
      const x = v / 255
      return sum + [0.2126, 0.7152, 0.0722][i]! * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
    }, 0)
  const [h, m] = [lys(a), lys(b)].sort((x, y) => y - x)
  return (h! + 0.05) / (m! + 0.05)
}

interface Ramme { x: number; y: number; width: number; height: number }
interface Valgramme { merke: string; valgt: boolean; x: number; y: number; b: number; h: number }

/**
 * Kontrasten til hvert ikon i bryteren, målt i et skjermbilde av bryteren:
 * `kontrast` mot flaten det står på (knotten for det valgte, sporet for de
 * andre), som er fargen like til venstre for ikonet, og `inni` mot sirkelen
 * ikonet tegnes i (øverst i sirkelen, over tegnet). Ikonet står med den
 * sterkeste streken sin (pikselen med høyest kontrast inni ikonets ramme).
 */
async function ikonkontraster(side: Side, bryteren: Side): Promise<{ merke: string; valgt: boolean; kontrast: number; inni: number }[]> {
  const ramme: Ramme = (await bryteren.boundingBox())!
  const valgene: Valgramme[] = await bryteren.locator('.trinnbryter__valg').evaluateAll((ns: Element[]) =>
    ns.map((n) => {
      const ikon = n.querySelector('.trinnbryter__symbol svg')!.getBoundingClientRect()
      return { merke: n.textContent!.trim(), valgt: n.classList.contains('trinnbryter__valg--valgt'), x: ikon.x, y: ikon.y, b: ikon.width, h: ikon.height }
    }),
  )
  const png = (await bryteren.screenshot({ animations: 'disabled' })).toString('base64')
  const piksler: { flate: number[]; sirkel: number[]; ikon: number[][] }[] = await side.evaluate(
    async ({ png, ramme, valgene }: { png: string; ramme: Ramme; valgene: Valgramme[] }) => {
      const bilde = new Image()
      bilde.src = `data:image/png;base64,${png}`
      await bilde.decode()
      const lerret = document.createElement('canvas')
      lerret.width = bilde.width
      lerret.height = bilde.height
      const g = lerret.getContext('2d')!
      g.drawImage(bilde, 0, 0)
      const skala = bilde.width / ramme.width
      const piksel = (x: number, y: number) => [...g.getImageData(Math.round((x - ramme.x) * skala), Math.round((y - ramme.y) * skala), 1, 1).data]
      return valgene.map((v) => {
        const flate = piksel(v.x - 3, v.y + v.h / 2)
        // Sirkelen har sentrum midt i ikonet og radius 9 i et rutenett på 24; tegnet begynner under 7.
        const sirkel = piksel(v.x + v.b / 2, v.y + (v.h * 5.5) / 24)
        const x0 = Math.round((v.x - ramme.x) * skala)
        const y0 = Math.round((v.y - ramme.y) * skala)
        const data = g.getImageData(x0, y0, Math.max(1, Math.round(v.b * skala)), Math.max(1, Math.round(v.h * skala))).data
        const ikon: number[][] = []
        for (let i = 0; i < data.length; i += 4) ikon.push([data[i]!, data[i + 1]!, data[i + 2]!])
        return { flate, sirkel, ikon }
      })
    },
    { png, ramme, valgene },
  )
  const sterkest = (ikon: number[][], mot: number[]) => Math.max(...ikon.map((p) => kontrast(p, mot)))
  return valgene.map((v: Valgramme, i: number) => ({ merke: v.merke, valgt: v.valgt, kontrast: sterkest(piksler[i]!.ikon, piksler[i]!.flate), inni: sterkest(piksler[i]!.ikon, piksler[i]!.sirkel) }))
}

/** Navnene i den første stillingsgruppen i oppsettet (LIS i Sandkasse), de aktive. */
const lisgruppen = () =>
  lokalSql(
    s,
    `select string_agg(m.syntetisk_navn, '|' order by m.syntetisk_navn) from personal.medarbeidere m
     where m.fagmiljo_id = '${sandkasse}' and m.aktiv_til is null and m.syntetisk_stilling_id::text in (
       select jsonb_array_elements_text(o.regler -> 'staffingLevels' -> 'groups' -> 0 -> 'categories')
       from personal.oppsett o where o.fagmiljo_id = '${sandkasse}' order by o.versjon desc limit 1)`,
  )
    .split('|')
    .filter(Boolean)

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('FE1 lokal administrator utpeker en ferieansvarlig; fanen står bare for den ferieansvarlige', async () => {
    await til(admin, '#/personal/medarbeidere')
    const seksjon = admin.getByRole('region', { name: 'Ferieansvarlige' })
    await innen(15_000, 'seksjonen Ferieansvarlige', () => seksjon.isVisible())
    krev(!(await fane(admin).isVisible()), 'fanen Ferie står for den som ikke er ferieansvarlig')
    await seksjon.getByLabel(ANSVARLIG).click()
    await innen(10_000, 'utpekingen i databasen', async () => lokalSql(s, `select count(*) from personal.ferieansvarlige where medarbeider_id = '${id(ANSVARLIG)}' and til is null`) === '1')
    await seksjon.scrollIntoViewIfNeeded()
    await bilde(admin, 'fe1-utpeking')
    visSom(ANSVARLIG)
    await til(admin, '#/personal/ferie')
    await innen(15_000, 'fanen Ferie', () => fane(admin).isVisible())
  })

  await qa.punkt('FE2 lista: ønskene per medarbeider, vurderingene lagres med en gang', async () => {
    await innen(15_000, 'Idas ønske', () => bryter(admin, NAVN.ida).isVisible())
    krev(await bryter(admin, NAVN.jonas).isVisible(), 'Jonas sitt ønske mangler')
    krev(await admin.getByText('Familiebesøk').isVisible(), 'merknaden mangler')
    await bilde(admin, 'fe2-lista')
    await velgVurdering(admin, NAVN.ida, 'Godkjenn')
    await velgVurdering(admin, NAVN.jonas, 'Avvis')
    await innen(10_000, 'vurderingene i databasen', async () => vurderinger() === 'godkjenn,avvis')
    await innen(10_000, '«Vurdert av»', () => admin.getByText(/Vurdert av/).first().isVisible())
    await bilde(admin, 'fe2-vurdert')
    return vurderinger()
  })

  await qa.punkt('FE3 bekreftelsen: godkjent blir Ferie, avvist fjernes', async () => {
    await admin.getByRole('region', { name: 'Bekreftelse' }).getByRole('button', { name: 'Bekreft' }).click()
    const dialog = admin.getByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    await innen(10_000, 'dialogen', () => dialog.isVisible())
    const tekst = (await dialog.innerText()).replace(/\s+/g, ' ')
    krev(tekst.includes(NAVN.ida) && tekst.includes(NAVN.jonas), `dialogen: ${tekst}`)
    await bilde(admin, 'fe3-dialog')
    await dialog.getByRole('button', { name: 'Bekreft og varsle' }).click()
    await innen(15_000, 'kvitteringen', () => admin.getByText(/Bekreftet: 1 godkjenning og 1 avvisning/).isVisible())
    krev(statuser(NAVN.ida, dag(0), dag(2)) === 'ferie,ferie,ferie', `Ida: ${statuser(NAVN.ida, dag(0), dag(2))}`)
    krev(statuser(NAVN.jonas, dag(3), dag(4)) === '', `Jonas: ${statuser(NAVN.jonas, dag(3), dag(4))}`)
    krev(lokalSql(s, `select count(*) from personal.ferievedtak where fagmiljo_id = '${sandkasse}'`) === '2', 'vedtakene')
    await bilde(admin, 'fe3-kvittering')
  })

  await qa.punkt('FE5 kalenderen: haken på godkjent ferie, og «Godkjent av leder» med hvem og når for medarbeideren', async () => {
    await tilVisning(admin, 'u', dag(0))
    await innen(10_000, 'haken', async () => (await celle(admin, NAVN.ida, dag(0)).locator('.kalendermerke__godkjent').count()) > 0)
    await bilde(admin, 'fe5-uka')
    await tilVisning(admin, 'm', dag(0))
    await innen(10_000, 'haken i måneden', async () => (await admin.locator('.maned__dag .kalendermerke__godkjent').count()) > 0)
    await bilde(admin, 'fe5-maneden')
    visSom(NAVN.ida)
    await tilVisning(admin, 'u', dag(0))
    await apneBoble(admin, NAVN.ida, dag(1), 'Bare denne dagen')
    const linje = boble(admin).locator('.statusboble__ferie--godkjent')
    await innen(10_000, '«Godkjent av leder» med hvem', async () => (await linje.innerText()).includes(ANSVARLIG))
    await bilde(admin, 'fe5-boblen')
    await lukkBoble(admin)
    return (await linje.count()) ? '' : undefined
  })

  await qa.punkt('FE8 bannerne på forsiden: × kvitterer, «Vis i kalenderen» åpner dagen', async () => {
    // Ett ønske: banneret sier datoene (#1160).
    const banner = (tekst: string | RegExp) => admin.locator('section.feriebeskjed', { hasText: tekst })
    const GODKJENT = /Ferieønsket ditt \d.+ er godkjent\./
    const AVVIST = /Ferieønsket ditt \d.+ er avvist\./
    visSom(NAVN.ida)
    await til(admin, '#/')
    await innen(15_000, 'banneret om godkjent', () => banner(GODKJENT).isVisible())
    await bilde(admin, 'fe8-godkjent')
    await banner(GODKJENT).getByRole('button', { name: /^Lukk/ }).click()
    await innen(10_000, 'kvitteringen', async () => lokalSql(s, `select count(*) from personal.feriebeskjeder where medarbeider_id = '${id(NAVN.ida)}' and kvittert_kl is not null`) === '1')
    await til(admin, '#/')
    await admin.waitForTimeout(1500)
    krev(!(await banner('godkjent').isVisible()), 'banneret står etter kvitteringen')
    visSom(NAVN.jonas)
    await til(admin, '#/')
    await innen(15_000, 'banneret om avvist', () => banner(AVVIST).isVisible())
    await bilde(admin, 'fe8-avvist')
    await banner(AVVIST).getByRole('link', { name: 'Vis i kalenderen' }).click()
    await innen(15_000, 'dagen i kalenderen', async () => admin.url().includes(`/kalender/dag/${dag(3)}`))
  })

  await qa.punkt('FE6 avslaget: bare medarbeideren ser markeringen, og fjerner den', async () => {
    visSom(NAVN.ida)
    await tilVisning(admin, 'u', dag(3))
    krev((await admin.locator('.ferieavslagsmerke').count()) === 0, 'en kollega ser avslaget')
    visSom(NAVN.jonas)
    await tilVisning(admin, 'u', dag(3))
    await innen(10_000, 'markeringen', async () => (await celle(admin, NAVN.jonas, dag(3)).locator('.ferieavslagsmerke').count()) > 0)
    await bilde(admin, 'fe6-avslag')
    // Dagen får en annen status: markeringen er en beskjed, ikke en status, og står ved siden av.
    registrer(NAVN.jonas, dag(3), 'hjemmekontor')
    await tilVisning(admin, 'u', dag(3))
    await innen(10_000, 'markeringen ved statusen', async () => (await celle(admin, NAVN.jonas, dag(3)).locator('.ferieavslagsmerke').count()) > 0)
    await tilVisning(admin, 'm', dag(3))
    await innen(10_000, 'markeringen i måneden', async () => (await admin.locator('.mkort--avslag').count()) > 0)
    await bilde(admin, 'fe6-maneden')
    await tilVisning(admin, 'u', dag(3))
    await apneBoble(admin, NAVN.jonas, dag(3), 'Bare denne dagen')
    await bilde(admin, 'fe6-boblen')
    await boble(admin).getByRole('button', { name: 'Fjern markeringen' }).click()
    await innen(10_000, 'slettet', async () => lokalSql(s, `select count(*) from personal.ferieavslag where medarbeider_id = '${id(NAVN.jonas)}' and slettet_kl is not null`) === '1')
    await lukkBoble(admin)
    krev((await admin.locator('.ferieavslagsmerke').count()) === 0, 'markeringen står')
    await til(admin, '#/')
    await admin.waitForTimeout(1500)
    krev((await admin.locator('.feriebeskjed').count()) === 0, 'banneret om avslaget står etter at markeringen er fjernet')
  })

  await qa.punkt('FE7 sletting av godkjent ferie spør først; «Avbryt» endrer ingenting', async () => {
    visSom(NAVN.ida)
    await tilVisning(admin, 'u', dag(0))
    const slett = async () => {
      await apneBoble(admin, NAVN.ida, dag(2), 'Bare denne dagen')
      await boble(admin).getByRole('button', { name: 'Slett' }).click()
    }
    const sporsmal = admin.getByRole('dialog', { name: 'Endre godkjent ferie?' })
    await slett()
    await innen(10_000, 'spørsmålet', () => sporsmal.isVisible())
    const tekst = (await sporsmal.innerText()).replace(/\s+/g, ' ')
    krev(/Ferien din er godkjent av leder/.test(tekst) && /GAT/.test(tekst), `teksten: ${tekst}`)
    await bilde(admin, 'fe7-sporsmal')
    await sporsmal.getByRole('button', { name: 'Avbryt' }).click()
    krev(statuser(NAVN.ida, dag(0), dag(2)) === 'ferie,ferie,ferie', `etter Avbryt: ${statuser(NAVN.ida, dag(0), dag(2))}`)
    await lukkBoble(admin).catch(() => {})
    await slett()
    await innen(10_000, 'spørsmålet', () => sporsmal.isVisible())
    await sporsmal.getByRole('button', { name: 'Jeg forstår – endre ferien' }).click()
    await innen(10_000, 'dagen slettet', async () => statuser(NAVN.ida, dag(0), dag(2)) === 'ferie,ferie')
    await innen(10_000, 'saken', async () => lokalSql(s, `select count(*) from personal.feriesaker where medarbeider_id = '${id(NAVN.ida)}'`) === '1')
    visSom(ANSVARLIG)
    return tekst
  })



  await qa.punkt('FE9 Endringer: saken med antallet på fanen, og «Gjenopprett» legger ferien inn igjen', async () => {
    await til(admin, '#/personal/ferie')
    await innen(15_000, 'antallet på Endringer', () => underfane(admin, /^Endringer.*1 til oppfølging/).isVisible())
    await underfane(admin, /^Endringer/).click()
    const sak = admin.getByRole('list', { name: 'Endringer i godkjent ferie' }).getByRole('listitem')
    await innen(10_000, 'saken', () => sak.first().isVisible())
    const tekst = (await sak.first().innerText()).replace(/\s+/g, ' ')
    krev(tekst.includes(NAVN.ida) && /Opprinnelig ferie/.test(tekst) && /fjernet/.test(tekst) && /Endret av/.test(tekst), `saken: ${tekst}`)
    await bilde(admin, 'fe9-endringer')
    await sak.first().getByRole('button', { name: 'Gjenopprett' }).click()
    const dialog = admin.getByRole('dialog', { name: 'Gjenopprette ferien?' })
    await innen(10_000, 'dialogen', () => dialog.isVisible())
    await bilde(admin, 'fe9-dialog')
    await dialog.getByRole('button', { name: 'Gjenopprett', exact: true }).click()
    await innen(10_000, 'ferien tilbake', async () => statuser(NAVN.ida, dag(0), dag(2)) === 'ferie,ferie,ferie')
    await innen(10_000, 'saken avklart', () => admin.getByText('Ingen endringer i godkjent ferie venter på oppfølging.').isVisible())
    return tekst
  })

  await qa.punkt('FE10 Arkiv: vedtakene, og avslaget omgjøres til godkjent på den ledige dagen', async () => {
    await underfane(admin, /^Arkiv/).click()
    const arkivet = admin.getByRole('list', { name: 'Arkivet' })
    await innen(15_000, 'arkivet', () => arkivet.isVisible())
    await bilde(admin, 'fe10-arkiv')
    await arkivet.getByRole('button', { name: new RegExp(`^Omgjør vedtaket for ${NAVN.jonas}`) }).click()
    await admin.getByRole('button', { name: 'Godkjenn i stedet' }).click()
    const dialog = admin.getByRole('dialog', { name: 'Godkjenne i stedet?' })
    await innen(10_000, 'dialogen', () => dialog.isVisible())
    // Dagen med Hjemmekontor (FE6) røres ikke.
    const tekst = (await dialog.innerText()).replace(/\s+/g, ' ')
    krev(/røres ikke/.test(tekst), `dialogen: ${tekst}`)
    await bilde(admin, 'fe10-dialog')
    await dialog.getByRole('button', { name: 'Godkjenn og varsle', exact: true }).click()
    await innen(10_000, 'kvitteringen', () => admin.getByText(`Vedtaket for ${NAVN.jonas} er omgjort.`).isVisible())
    krev(statuser(NAVN.jonas, dag(3), dag(4)) === 'hjemmekontor,ferie', `Jonas: ${statuser(NAVN.jonas, dag(3), dag(4))}`)
    await bilde(admin, 'fe10-omgjort')
    return tekst
  })

  await qa.punkt('FE11 bemanningen: sårbare perioder, scenarioet og tidslinjen med vurderingen', async () => {
    // Alle i den første stillingsgruppen unntatt to har ferie mandag; den ene av dem ønsker fri samme dag.
    const gruppe = lisgruppen()
    krev(gruppe.length >= 3, `gruppen har ${gruppe.length}`)
    const [x, , ...resten] = gruppe
    for (const n of resten) registrer(n, dag(14), 'ferie')
    registrer(x!, dag(14), 'onske-fri')
    await til(admin, '#/personal/ferie')
    // Underfanen huskes (Arkiv etter FE10).
    await underfane(admin, /^Ferieønsker/).click()
    const sarbare = admin.locator('details.ferie__sarbare')
    await innen(15_000, '«Sårbare perioder»', () => sarbare.isVisible())
    const perioden = sarbare.getByRole('button', { name: new RegExp(datospenn(dag(14), dag(14), I_DAG)) })
    await innen(10_000, 'den sårbare dagen', async () => (await perioden.getAttribute('data-niva')) === 'sarbar')
    await bilde(admin, 'fe11-sarbare')
    await trinn(admin, 'Visning', 'Tidslinje')
    const tidslinjen = admin.getByRole('region', { name: 'Tidslinje over ferieønskene' })
    await innen(15_000, 'tidslinjen', () => tidslinjen.isVisible())
    const onsket = tidslinjen.getByRole('button', { name: new RegExp(`^${x}, .*ferieønske, ikke vurdert`) })
    await onsket.scrollIntoViewIfNeeded()
    await bilde(admin, 'fe11-tidslinje')
    await onsket.click()
    await velgVurdering(admin, x!, 'Godkjenn')
    await innen(10_000, 'svært sårbar med godkjenningen', async () => (await perioden.getAttribute('data-niva')) === 'kritisk')
    await innen(10_000, 'ønsket foreløpig godkjent', () => tidslinjen.getByRole('button', { name: new RegExp(`^${x}, .*foreløpig godkjent`) }).isVisible())
    await bilde(admin, 'fe11-vurdert')
    await trinn(admin, 'Visning', 'Liste')
    return `${x} og ${resten.length} med ferie`
  })

  await qa.punkt('FE12 den vanlige kalenderen: sårbar bemanning ved datoen, uten de foreløpige vurderingene', async () => {
    await tilVisning(admin, 'u', dag(14))
    const hode = admin.locator(`th[data-bemanning]`, { has: admin.locator('.kolhode__bemanning') })
    await innen(10_000, 'merket ved datoen', () => hode.first().isVisible())
    // Bare kalenderen teller: ønsket står der som «Ønske om fri» (ikke til stede), så én er igjen, svært sårbar.
    // Den foreløpige godkjenningen (FE11) endrer ingenting her.
    krev((await hode.first().getAttribute('data-bemanning')) === 'kritisk', `nivået: ${await hode.first().getAttribute('data-bemanning')}`)
    // Hintet sier at fraværet er et ønske ingen har avgjort (#1156).
    const hint = (await hode.first().locator('.kolhode__bemanning').getAttribute('data-hint')) ?? ''
    krev(/av \d+ til stede \(\d+ med ønske om fri\)/.test(hint), `hintet: ${hint}`)
    await bilde(admin, 'fe12-kalenderen')
  })

  await qa.punkt('FE11b Regler: ferieplanleggingen og stillingsgruppene med tersklene', async () => {
    // Fanen Regler er den lokale administratorens; den ferieansvarlige («Vis som») ser den ikke.
    somSegSelv()
    try {
      await til(admin, '#/personal/regler')
      const grupper = admin.getByRole('table', { name: 'Stillingsgrupper' })
      await innen(15_000, 'stillingsgruppene', () => grupper.isVisible())
      krev((await admin.getByRole('checkbox', { name: 'Ferieønsker behandles i fanen Ferie' }).isChecked()) === true, 'ferieplanleggingen er av')
      const sarbar = await grupper.getByRole('textbox', { name: 'Sårbar under, stillingsgruppe 1', exact: true }).inputValue()
      krev(sarbar === '3', `sårbar under ${sarbar}`)
      await admin.getByRole('heading', { name: 'Ferieplanlegging' }).scrollIntoViewIfNeeded()
      await bilde(admin, 'fe11b-regler')
    } finally {
      visSom(ANSVARLIG)
    }
  })

  await qa.punkt('FE13 del opp ønsket: «…»-menyen, dialogen og én vurdering per del', async () => {
    for (const n of [21, 22, 23]) registrer(NAVN.henrik, dag(n), 'onske-fri')
    await til(admin, '#/personal/ferie')
    await underfane(admin, /^Ferieønsker/).click()
    const meny = admin.getByRole('button', { name: `Flere valg for ønsket til ${NAVN.henrik}, ${datospenn(dag(21), dag(23), I_DAG)}` })
    await innen(15_000, 'menyen på ønsket', () => meny.isVisible())
    await meny.click()
    await admin.getByRole('button', { name: 'Del opp ønsket' }).click()
    const dialog = admin.getByRole('dialog', { name: 'Del opp ønsket' })
    await innen(10_000, 'dialogen', () => dialog.isVisible())
    await bilde(admin, 'fe13-dialog')
    await dialog.getByRole('button', { name: 'Del opp', exact: true }).click()
    await innen(10_000, 'to vurderinger', async () => (await bryter(admin, NAVN.henrik).count()) === 2)
    await innen(10_000, 'delene i databasen', async () => lokalSql(s, `select jsonb_array_length(deler) from personal.ferievurderinger where medarbeider_id = '${id(NAVN.henrik)}'`) === '2')
    await bryter(admin, NAVN.henrik).first().scrollIntoViewIfNeeded()
    await bilde(admin, 'fe13-delt')
  })

  await qa.punkt('FE14 kontrasten i vurderingsbryteren: hvert ikon, valgt og ikke, lyst og mørkt, PC og mobil', async () => {
    registrer(NAVN.sanna, dag(28), 'onske-fri')
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })
    const svake: string[] = []
    const malinger: string[] = []
    let svakest = Infinity
    try {
      for (const [hvor, side] of [['PC', admin], ['mobil', mobil]] as const) {
        qa.side = side
        await til(side, '#/personal/ferie')
        await underfane(side, /^Ferieønsker/).click()
        const bryteren = bryter(side, NAVN.sanna).locator('.trinnbryter')
        await innen(15_000, 'Sannas ønske', () => bryteren.isVisible())
        await bryteren.scrollIntoViewIfNeeded()
        for (const tema of ['lyst', 'moerkt'] as const) {
          await side.evaluate((t: string) => document.documentElement.setAttribute('data-tema', t), tema)
          for (const valg of ['Ikke vurdert', 'Godkjenn', 'Avvis']) {
            await velgVurdering(side, NAVN.sanna, valg)
            await innen(5_000, `${valg} valgt`, async () => (await bryteren.locator('.trinnbryter__valg--valgt').innerText()).trim() === valg || (await bryteren.locator('.trinnbryter__valg--valgt').getAttribute('title')) === valg)
            await side.waitForTimeout(400)
            for (const m of await ikonkontraster(side, bryteren)) {
              svakest = Math.min(svakest, m.kontrast, m.inni)
              const hva = `${hvor} ${tema}, ${valg} valgt: ${m.merke || '(ikon)'}${m.valgt ? ' (valgt)' : ''}`
              if (m.kontrast < 4.5) svake.push(`${hva} ${m.kontrast.toFixed(2)}:1`)
              if (m.inni < 4.5) svake.push(`${hva} inni sirkelen ${m.inni.toFixed(2)}:1`)
              malinger.push(`${hva}: ${m.kontrast.toFixed(1)} / inni ${m.inni.toFixed(1)}`)
            }
            await bilde(side, `fe14-${hvor.toLowerCase()}-${tema}-${valg.toLowerCase().replace(/\s+/g, '-')}`)
          }
        }
      }
    } finally {
      await mobil.context().close()
      qa.side = admin
      await admin.evaluate(() => document.documentElement.removeAttribute('data-tema'))
    }
    logg(malinger.join('\n'))
    krev(svake.length === 0, `for svak kontrast: ${svake.join('; ')}`)
    return `svakeste ikon ${svakest.toFixed(2)}:1`
  })

  await qa.punkt('FE15 månedsnavnene i ferietidslinjen står innenfor sin måned når den rulles, PC og mobil', async () => {
    // Et ønske langt fram gir en tidslinje over flere måneder.
    registrer(NAVN.maja, dag(110), 'onske-fri')
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    const funn: string[] = []
    try {
      for (const [hvor, side] of [['PC', admin], ['mobil', mobil]] as const) {
        qa.side = side
        await til(side, '#/personal/ferie')
        await underfane(side, /^Ferieønsker/).click()
        await trinn(side, 'Visning', 'Tidslinje')
        const rull = side.getByRole('region', { name: 'Tidslinje over ferieønskene' })
        await innen(15_000, 'tidslinjen', () => rull.isVisible())
        const maneder = await rull.locator('.ferie__tl-maned').count()
        krev(maneder >= 4, `${hvor}: tidslinjen har ${maneder} måneder`)
        const ytterst = await rull.evaluate((e: HTMLElement) => e.scrollWidth - e.clientWidth)
        for (const andel of [0.25, 0.5, 0.75, 1]) {
          await rull.evaluate((e: HTMLElement, x: number) => (e.scrollLeft = x), Math.round(ytterst * andel))
          await side.waitForTimeout(200)
          const navn: { navn: string; celle: number[]; tekst: number[]; venstre: number }[] = await rull.evaluate((e: HTMLElement) => {
            const venstre = e.querySelector('.ferie__tl-hjorne')!.getBoundingClientRect().right
            return [...e.querySelectorAll('.ferie__tl-maned')].map((c) => {
              const celle = c.getBoundingClientRect()
              const tekst = c.querySelector('.ferie__tl-mndnavn')!.getBoundingClientRect()
              return { navn: c.textContent!, celle: [celle.left, celle.right], tekst: [tekst.left, tekst.right], venstre }
            })
          })
          // Hvert navn står innenfor sin måned (en kort måned i kanten klipper det), og de synlige overlapper aldri.
          const synlige = navn.filter((n) => n.celle[1]! > n.venstre + 1)
          for (const n of navn) if (n.tekst[0]! < n.celle[0]! - 1) funn.push(`${hvor} ${andel}: «${n.navn}» står foran sin måned`)
          for (let i = 1; i < synlige.length; i++) {
            const a = synlige[i - 1]!
            const b = synlige[i]!
            if (Math.min(a.tekst[1]!, a.celle[1]!) > b.tekst[0]! + 1) funn.push(`${hvor} ${andel}: «${a.navn}» og «${b.navn}» overlapper`)
          }
          // Den første synlige måneden står fast ved navnekolonnen, til slutten av måneden skyver navnet ut.
          const forste = synlige[0]
          if (forste) {
            const bredde = forste.tekst[1]! - forste.tekst[0]!
            const ventet = Math.max(forste.celle[0]!, Math.min(forste.venstre, forste.celle[1]! - bredde))
            if (Math.abs(forste.tekst[0]! - ventet) > 2) funn.push(`${hvor} ${andel}: «${forste.navn}» står ved ${Math.round(forste.tekst[0]!)} px, ventet ${Math.round(ventet)} (måneden ${forste.celle.map(Math.round).join("–")}, navnekolonnen slutter ved ${Math.round(forste.venstre)})`)
          }
          if (andel === 0.5) await bilde(side, `fe15-${hvor.toLowerCase()}-tidslinje`)
        }
        await trinn(side, 'Visning', 'Liste')
      }
    } finally {
      await mobil.context().close()
      qa.side = admin
    }
    krev(funn.length === 0, funn.join('; '))
  })

  await qa.punkt('FE16 tidslinjen slutter ved den siste ønskedagen, og merkene langs rullefeltet ruller til ønsket, lyst og mørkt', async () => {
    // Ønsket fra FE15 (dag 110) er det siste på tidslinjen; et ønske over et år senere strekker den ikke ut.
    registrer(NAVN.maja, dag(520), 'onske-fri')
    qa.side = admin
    await til(admin, '#/personal/ferie')
    await underfane(admin, /^Ferieønsker/).click()
    await trinn(admin, 'Visning', 'Tidslinje')
    const rull = admin.getByRole('region', { name: 'Tidslinje over ferieønskene' })
    await innen(15_000, 'tidslinjen', () => rull.isVisible())
    const siste = await rull.evaluate((e: HTMLElement) => [...e.querySelectorAll<HTMLElement>('.ferie__tl-dato')].at(-1)!.title)
    krev(siste.includes(String(Number(dag(110).slice(8, 10)))), `den siste datoen er «${siste}», ventet ${dag(110)}`)
    const merker = admin.locator('.ferie__tl-merker')
    await innen(5_000, 'merkene', () => merker.isVisible())
    const antall = await merker.locator('.ferie__tl-rullemerke').count()
    krev(antall > 0, 'ingen merker')
    // Det siste merket står helt til høyre, og et trykk på det ruller til ønsket.
    await rull.evaluate((e: HTMLElement) => (e.scrollLeft = 0))
    await merker.scrollIntoViewIfNeeded()
    const pos = await merker.evaluate((m: HTMLElement) => {
      const b = m.firstElementChild!.getBoundingClientRect()
      const x = Math.max(...[...m.querySelectorAll('.ferie__tl-rullemerke')].map((r) => r.getBoundingClientRect().right))
      return { andel: (x - b.left) / b.width }
    })
    krev(pos.andel > 0.95, `det siste merket slutter ved ${(pos.andel * 100).toFixed(1)} % av banen`)
    await bilde(admin, 'fe16-tidslinje-merker-lyst')
    const boks = (await merker.locator('.ferie__tl-rullemerke').evaluateAll((r: Element[]) => {
      const siste = r.reduce((a: Element, b: Element) => (b.getBoundingClientRect().right > a.getBoundingClientRect().right ? b : a))
      const x = siste.getBoundingClientRect()
      return { x: x.left + x.width / 2, y: x.top + x.height / 2 }
    }))!
    await admin.mouse.click(boks.x, boks.y)
    await innen(5_000, 'rullet til det siste ønsket', async () => {
      const synlig = await rull.evaluate((e: HTMLElement) => {
        const r = e.getBoundingClientRect()
        const knapper = [...e.querySelectorAll<HTMLElement>('.ferie__tl-onske')]
        const lengst = knapper.reduce((a, b) => (b.offsetLeft > a.offsetLeft ? b : a))
        const k = lengst.getBoundingClientRect()
        return k.left >= r.left && k.right <= r.right
      })
      return synlig
    })
    await admin.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await bilde(admin, 'fe16-tidslinje-merker-morkt')
    await admin.evaluate(() => document.documentElement.removeAttribute('data-tema'))
    // Det senere ønsket står ikke på tidslinjen, det sies, og «Vis dem» setter datofilteret.
    const senere = admin.getByText(/^1 ønske etter .* står ikke på tidslinjen\./)
    await innen(5_000, 'meldingen om det senere ønsket', () => senere.isVisible())
    await senere.getByRole('button', { name: 'Vis dem' }).click()
    await innen(10_000, 'det senere ønsket på tidslinjen', () =>
      rull.getByRole('button', { name: new RegExp(`^${NAVN.maja}, ${datospenn(dag(520), dag(520), I_DAG)}, ferieønske`) }).isVisible(),
    )
    await admin.getByRole('button', { name: 'Nullstill filtrene' }).click()
    await trinn(admin, 'Visning', 'Liste')
    return `${antall} merker`
  })

  await qa.punkt('FE4 mobil, mørkt: lista med vurderingene og tidslinjen', async () => {
    registrer(NAVN.noor, dag(7), 'onske-fri')
    registrer(NAVN.noor, dag(8), 'onske-fri')
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/personal/ferie`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await innen(15_000, 'Noors ønske', () => bryter(mobil, NAVN.noor).isVisible())
    // Vurderingen fra FE11 står fortsatt; Noors kommer først (tidligere datoer).
    await velgVurdering(mobil, NAVN.noor, 'Godkjenn')
    await innen(10_000, 'vurderingen i databasen', async () => vurderinger().startsWith('godkjenn,'))
    await bilde(mobil, 'fe4-mobil')
    const bredde = () => mobil.evaluate(() => document.documentElement.scrollWidth)
    krev((await bredde()) <= 390, `siden er ${await bredde()} px bred`)
    // Tidslinjen ruller for seg; navnene står fast til venstre.
    await trinn(mobil, 'Visning', 'Tidslinje')
    const tidslinjen = mobil.getByRole('region', { name: 'Tidslinje over ferieønskene' })
    await innen(15_000, 'tidslinjen', () => tidslinjen.isVisible())
    const onsket = tidslinjen.getByRole('button', { name: new RegExp(`^${NAVN.noor}, .*foreløpig godkjent`) }).first()
    await onsket.scrollIntoViewIfNeeded()
    await bilde(mobil, 'fe4-mobil-tidslinje')
    krev((await bredde()) <= 390, `siden er ${await bredde()} px bred med tidslinjen`)
    // Og innholdet er ikke bare klippet: tidslinjen slutter innenfor skjermen.
    const boks = await tidslinjen.boundingBox()
    krev(!!boks && boks.x + boks.width <= 390, `tidslinjen går til ${boks && boks.x + boks.width} px`)
    await trinn(mobil, 'Visning', 'Liste')
  })
} finally {
  rydd()
  ryddFerie()
  await miljo.avslutt()
  rapport()
}
