/**
 * Felles oppsett for veiledningene til medarbeiderne (innloggingsguiden,
 * `innloggingsguideTekst.ts`, og kalenderveiledningen,
 * `kalenderguideTekst.ts`): teksten er data av typen `Guide`, bildene tas av
 * skriptet for hver veiledning, og her settes de sammen til en PDF i A4. Får
 * en side fra nettleseren testmiljøet allerede har åpnet; alt hentes fra
 * disken.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

type Pw = any

export type Enhet = 'pc' | 'mobil' | 'epost'

export interface Steg {
  tekst: string
  bilde?: string
  enhet?: Enhet
  /** Et kort råd under steget. */
  tips?: string
}

export interface Del {
  tittel: string
  ingress: string
  steg: Steg[]
  /** Til slutt i delen, i en egen boks. */
  merk?: string[]
  /** Høyst så mange steg på en side (standard fire); færre gir større bilder. */
  perSide?: number
}

export interface Guide {
  tittel: string
  undertittel: string
  innledning: string[]
  /** Adressen i rammen rundt bildene, for PC og mobil. */
  adresse: Record<'pc' | 'mobil', string>
  /** Adressene som står uthevet på forsiden. */
  adresser?: { hvor: string; adresse: string }[]
  /** Boksene til høyre på forsiden, over innholdet. */
  bokser: { tittel: string; punkter: string[] }[]
  deler: Del[]
  avslutning: { tittel: string; punkter: string[] }
  /**
   * Fordel stegene etter formen på bildene i stedet for et fast antall per
   * side: et liggende bilde tar to plasser og et stående én, og hver side har
   * så mange plasser. Kolonnene blir like brede som plassene, så et utsnitt
   * fra PC-en får dobbelt så mye bredde som en meny.
   */
  plasserPerSide?: number
}

const kreve = createRequire(import.meta.url)
const base64 = (sti: string) => readFileSync(sti).toString('base64')
const skrift = (pakke: string, fil: string) => `data:font/woff2;base64,${base64(kreve.resolve(`@fontsource-variable/${pakke}/files/${fil}`))}`

const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** Bildet i en ramme som ligner enheten: nettleservindu på PC-en, telefon for mobilen. */
function ramme(guide: Guide, mappe: string, navn: string, enhet: Enhet): { html: string } {
  const sti = join(mappe, `${navn}.png`)
  const bilde = `<img src="data:image/png;base64,${base64(sti)}" alt="">`
  if (enhet === 'mobil') return { html: `<div class="telefon"><div class="telefon__topp">${guide.adresse.mobil}</div>${bilde}</div>` }
  if (enhet === 'epost') return { html: `<div class="epost"><div class="epost__topp">Outlook</div>${bilde}</div>` }
  return {
    html: `<div class="nettleser"><div class="nettleser__topp"><i></i><i></i><i></i><span>${guide.adresse.pc}</span></div>${bilde}</div>`,
  }
}

/** Bredden og høyden til PNG-bildet, fra hodet i fila. */
function storrelse(sti: string): { bredde: number; hoyde: number } {
  const b = readFileSync(sti)
  return { bredde: b.readUInt32BE(16), hoyde: b.readUInt32BE(20) }
}

/** Plassene steget tar når stegene fordeles etter bildene: to for et liggende bilde, ellers én. */
function plasser(mappe: string, s: Steg): number {
  if (!s.bilde) return 1
  const { bredde, hoyde } = storrelse(join(mappe, `${s.bilde}.png`))
  return bredde >= hoyde * LIGGENDE ? 2 : 1
}

/** Bildehøyden (mm) når stegene fordeles etter bildene; lavere på en side der teksten ellers ville skjøvet bildene over på neste. */
const BILDE_MAKS_MM = 100
const BILDE_MIN_MM = 40
/** A4 liggende og margene i `@page`: innholdet på en side (mm). */
const SIDE_MM = { bredde: 297 - 2 * 14, hoyde: 210 - 12 - 14 }

/** Så mye bredere enn høyt et bilde må være for å regnes som liggende. */
const LIGGENDE = 1.3

/** Stegene i rekkefølge på sider med høyst `maks` plasser og `perSide` steg på hver. */
function etterPlass(vekter: number[], maks: number, perSide: number): number[][] {
  const sider: number[][] = []
  vekter.forEach((v, i) => {
    const siste = sider.at(-1)
    const brukt = siste?.reduce((sum, j) => sum + vekter[j]!, 0) ?? Infinity
    if (siste && brukt + v <= maks && siste.length < perSide) siste.push(i)
    else sider.push([i])
  })
  return sider
}

function steg(guide: Guide, mappe: string, s: Steg, nr: number): string {
  const tips = s.tips ? `<p class="tips"><b>Tips:</b> ${s.tips}</p>` : ''
  const tekst = `<div class="steg__tekst"><span class="nr">${nr}</span><div><p>${s.tekst}</p>${tips}</div></div>`
  if (!s.bilde) return `<section class="steg">${tekst}</section>`
  const r = ramme(guide, mappe, s.bilde, s.enhet ?? 'pc')
  return `<section class="steg">${tekst}<div class="steg__bilde">${r.html}</div></section>`
}

/** Høyst så mange steg på en side når delen ikke sier noe annet. */
const MAKS_PER_SIDE = 4

/** Stegene fordelt på sider med høyst `maks` på hver, jevnt (fem blir 3 + 2, seks blir 3 + 3). */
function sider<T>(alle: T[], maks: number): T[][] {
  const antall = Math.ceil(alle.length / maks)
  const per = Math.ceil(alle.length / antall)
  return Array.from({ length: antall }, (_, i) => alle.slice(i * per, (i + 1) * per))
}

export function guideHtml(guide: Guide, mappe: string): string {
  const ikon = `data:image/svg+xml;base64,${base64(join(process.cwd(), 'public/favicon.svg'))}`
  // Hver del på egne liggende sider, med stegene i én rad per side.
  const deler = guide.deler
    .map((d, i) => {
      const stegene = d.steg.map((s, j) => steg(guide, mappe, s, j + 1))
      const del = `<span class="del__nr">Del ${i + 1}</span>`
      const perSide = d.perSide ?? MAKS_PER_SIDE
      // Hver side: stegene og kolonnebreddene (CSS) for raden.
      let delt: { rad: string[]; kolonner: string; pcMaks: string; klasse: string }[]
      if (guide.plasserPerSide) {
        const vekter = d.steg.map((s) => plasser(mappe, s))
        delt = etterPlass(vekter, guide.plasserPerSide, perSide).map((ider) => ({
          rad: ider.map((j) => stegene[j]!),
          kolonner: ider.map((j) => `${vekter[j]}fr`).join(' '),
          pcMaks: '100%',
          klasse: 'rad rad--etter-bildet',
        }))
      } else {
        const sidene = sider(stegene, perSide)
        const kolonner = sidene[0]!.length
        delt = sidene.map((rad) => ({ rad, kolonner: `repeat(${kolonner}, 1fr)`, pcMaks: kolonner > 2 ? '82mm' : '100%', klasse: 'rad' }))
      }
      return delt
        .map(({ rad, kolonner, pcMaks, klasse }, k) => {
          const topp = k === 0 ? `${del}<h2>${d.tittel}</h2><p class="ingress">${d.ingress}</p>` : `${del}<h2>${d.tittel} <span class="forts">(fortsatt)</span></h2>`
          return `<article class="side"><header class="del__topp">${topp}</header><div class="${klasse}" style="--kolonner:${kolonner};--pc-maks:${pcMaks}">${rad.join('')}</div></article>`
        })
        .join('\n')
    })
    .join('\n')
  const merk = guide.deler.flatMap((d) => d.merk ?? [])
  return `<!doctype html><html lang="nb"><head><meta charset="utf-8"><title>${escape(guide.tittel)}</title><style>
  @font-face { font-family: 'Newsreader'; src: url(${skrift('newsreader', 'newsreader-latin-wght-normal.woff2')}) format('woff2'); font-weight: 200 800; }
  @font-face { font-family: 'Public Sans'; src: url(${skrift('public-sans', 'public-sans-latin-wght-normal.woff2')}) format('woff2'); font-weight: 100 900; }
  @font-face { font-family: 'Public Sans'; src: url(${skrift('public-sans', 'public-sans-latin-ext-wght-normal.woff2')}) format('woff2'); font-weight: 100 900; unicode-range: U+0100-024F; }
  @page { size: A4 landscape; margin: 12mm 14mm 14mm; }
  :root { --teal: #0f6b6b; --teal-lys: #e3efee; --sand: #f4efe8; --strek: #ddd3c5; --tekst: #1f2523; --dempet: #5d6663; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 10.5pt/1.5 'Public Sans', sans-serif; color: var(--tekst); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1, h2 { font-family: 'Newsreader', Georgia, serif; font-weight: 500; margin: 0; letter-spacing: -0.01em; }
  b { font-weight: 650; }
  .forside { display: grid; grid-template-columns: 1.15fr 1fr; gap: 6mm 12mm; align-content: start; }
  .forside__venstre, .forside__hoyre { display: flex; flex-direction: column; gap: 5mm; }
  .merke { display: flex; align-items: center; gap: 4mm; font: 500 22pt 'Newsreader', serif; color: var(--tekst); }
  .merke img { width: 14mm; height: 14mm; }
  .forside h1 { font-size: 30pt; line-height: 1.1; margin-top: 4mm; }
  .forside .under { font-size: 13pt; color: var(--dempet); margin: 0; }
  .forside p { margin: 0 0 2.5mm; }
  .boks { background: var(--sand); border-radius: 4mm; padding: 5mm 6mm; }
  .boks h3 { margin: 0 0 2mm; font: 650 10.5pt 'Public Sans', sans-serif; text-transform: uppercase; letter-spacing: 0.06em; color: var(--teal); }
  .boks ul { margin: 0; padding-left: 5mm; } .boks li { margin: 1mm 0; }
  .adresser { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
  .adresse { border: 1.5px solid var(--teal); border-radius: 4mm; padding: 4mm 5mm; }
  .adresse span { display: block; color: var(--dempet); font-size: 9.5pt; }
  .adresse strong { font-size: 15pt; color: var(--teal); font-weight: 650; }
  .innhold { list-style: none; padding: 0; margin: 0; display: grid; gap: 2.5mm; counter-reset: del; }
  .innhold li { counter-increment: del; display: flex; gap: 3mm; align-items: baseline; font-size: 11.5pt; }
  .innhold li::before { content: counter(del); flex: 0 0 7mm; height: 7mm; border-radius: 50%; background: var(--teal); color: #fff; font-weight: 650; font-size: 10pt; display: inline-grid; place-items: center; }
  .forside { break-after: page; }
  .side { break-before: page; }
  .forts { color: var(--dempet); font-size: 13pt; }
  .del__topp { border-bottom: 1px solid var(--strek); padding-bottom: 3mm; margin-bottom: 5mm; }
  .del__nr { color: var(--teal); font-weight: 650; text-transform: uppercase; letter-spacing: 0.08em; font-size: 9.5pt; }
  .side h2 { font-size: 20pt; margin: 0.5mm 0 1mm; }
  .ingress { margin: 0; color: var(--dempet); font-size: 11pt; }
    .rad { display: grid; grid-template-columns: var(--kolonner); gap: 8mm; }
  .steg { display: flex; flex-direction: column; gap: 3mm; }
  .steg__tekst { display: flex; gap: 2.5mm; font-size: 10pt; line-height: 1.45; }
    .steg__tekst p { margin: 0 0 1.5mm; }
  .nr { flex: 0 0 7mm; height: 7mm; border-radius: 50%; background: var(--teal); color: #fff; font-weight: 650; display: grid; place-items: center; font-size: 9.5pt; }
  .tips { color: var(--dempet); font-size: 9pt; background: var(--teal-lys); border-radius: 2.5mm; padding: 1.8mm 3mm; }
  .tips b { color: var(--teal); }
  .steg__bilde { display: flex; justify-content: center; }
  .steg img { display: block; width: 100%; }
  .rad--etter-bildet .nettleser { width: fit-content; max-width: 100%; }
  .rad--etter-bildet .nettleser img { width: auto; max-width: 100%; max-height: var(--bilde-maks, ${BILDE_MAKS_MM}mm); }
  .telefon { width: 100%; max-width: 54mm; border: 2mm solid #23292a; border-radius: 6.5mm; overflow: hidden; background: #fff; box-shadow: 0 1mm 3mm rgba(0,0,0,.12); }
  .telefon__topp { background: #ece7df; text-align: center; font-size: 7pt; color: var(--dempet); padding: 1.6mm 0 1.2mm; }
  .nettleser, .epost { width: 100%; max-width: var(--pc-maks, 82mm); border: 1px solid #cfc6b8; border-radius: 3mm; overflow: hidden; box-shadow: 0 1mm 3mm rgba(0,0,0,.08); background: #fff; }
  .nettleser__topp, .epost__topp { display: flex; align-items: center; gap: 1.3mm; background: #ece7df; padding: 1.8mm 3mm; font-size: 8pt; color: var(--dempet); }
  .nettleser__topp i { width: 2.2mm; height: 2.2mm; border-radius: 50%; background: #cfc6b8; }
  .nettleser__topp span { margin-left: 2mm; background: #fff; border-radius: 2mm; padding: 0.6mm 3mm; flex: 1; }
  .epost__topp { background: #0f6cbd; color: #fff; font-weight: 600; }
  .merk { break-inside: avoid; margin-top: 5mm; border-left: 1.2mm solid #c0563b; background: #fbeee9; border-radius: 0 3mm 3mm 0; padding: 4mm 5mm; }
  .merk b { color: #a8432a; } .merk ul { margin: 1.5mm 0 0; padding-left: 5mm; } .merk li { margin: 1mm 0; }
  .slutt h2 { font-size: 22pt; margin-bottom: 3mm; }
  .slutt > ul { font-size: 11pt; max-width: 200mm; }
  .slutt li { margin: 2mm 0; }
  </style></head><body>
  <div class="forside">
    <div class="forside__venstre">
      <div class="merke"><img src="${ikon}" alt="">nanomol</div>
      <h1>${guide.tittel}</h1>
      <p class="under">${guide.undertittel}</p>
      <div>${guide.innledning.map((p) => `<p>${p}</p>`).join('')}</div>
      ${guide.adresser ? `<div class="adresser">${guide.adresser.map((a) => `<div class="adresse"><span>${a.hvor}</span><strong>${a.adresse}</strong></div>`).join('')}</div>` : ''}
    </div>
    <div class="forside__hoyre">
      ${guide.bokser.map((b) => `<div class="boks"><h3>${b.tittel}</h3><ul>${b.punkter.map((t) => `<li>${t}</li>`).join('')}</ul></div>`).join('')}
      <div class="boks"><h3>Innhold</h3><ol class="innhold">${guide.deler.map((d) => `<li>${d.tittel}</li>`).join('')}</ol></div>
    </div>
  </div>
  ${deler}
  <article class="side slutt"><h2>${guide.avslutning.tittel}</h2><ul>${guide.avslutning.punkter.map((p) => `<li>${p}</li>`).join('')}</ul>
    ${merk.length ? `<aside class="merk"><b>Viktig</b><ul>${merk.map((m) => `<li>${m}</li>`).join('')}</ul></aside>` : ''}</article>
  </body></html>`
}

/** Lager PDF-en for `guide`, med bildene i `mappe`, på `ut` med siden `side`. */
export async function lagGuidePdf(side: Pw, guide: Guide, mappe: string, ut: string): Promise<void> {
  // Skjermen like bred som innholdet på en utskrevet side, så sidene kan måles før utskriften.
  const px = (mm: number) => Math.floor((mm * 96) / 25.4)
  await side.setViewportSize({ width: px(SIDE_MM.bredde), height: px(SIDE_MM.hoyde) })
  await side.emulateMedia({ media: 'print' })
  await side.setContent(guideHtml(guide, mappe), { waitUntil: 'load' })
  await side.evaluate(() => document.fonts.ready)
  // En side som ikke får plass, får lavere bilder, 5 mm av gangen, til den gjør det.
  await side.evaluate(
    ({ hoyde, maks, min }: { hoyde: number; maks: number; min: number }) => {
      for (const s of document.querySelectorAll<HTMLElement>('.side')) {
        for (let mm = maks; s.getBoundingClientRect().height > hoyde && mm > min; mm -= 5) s.style.setProperty('--bilde-maks', `${mm - 5}mm`)
      }
    },
    { hoyde: px(SIDE_MM.hoyde), maks: BILDE_MAKS_MM, min: BILDE_MIN_MM },
  )
  await side.pdf({
    path: ut,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;font:8px sans-serif;color:#888;padding:0 14mm;display:flex;justify-content:space-between"><span>${escape(guide.tittel)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  })
}
