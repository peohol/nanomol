/**
 * Setter sammen innloggingsguiden (teksten i `innloggingsguideTekst.ts`,
 * bildene fra `innloggingsguide.ts`) til en PDF i A4. Får en side fra
 * nettleseren testmiljøet allerede har åpnet; alt hentes fra disken.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ADRESSE, GUIDE, type Enhet, type Steg } from './innloggingsguideTekst'

type Pw = any

const kreve = createRequire(import.meta.url)
const base64 = (sti: string) => readFileSync(sti).toString('base64')
const skrift = (pakke: string, fil: string) => `data:font/woff2;base64,${base64(kreve.resolve(`@fontsource-variable/${pakke}/files/${fil}`))}`

const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** Bildet i en ramme som ligner enheten: nettleservindu på PC-en, telefon for mobilen. */
function ramme(mappe: string, navn: string, enhet: Enhet): { html: string } {
  const sti = join(mappe, `${navn}.png`)
  const bilde = `<img src="data:image/png;base64,${base64(sti)}" alt="">`
  if (enhet === 'mobil') return { html: `<div class="telefon"><div class="telefon__topp">${ADRESSE.mobil}</div>${bilde}</div>` }
  if (enhet === 'epost') return { html: `<div class="epost"><div class="epost__topp">Outlook</div>${bilde}</div>` }
  return {
    html: `<div class="nettleser"><div class="nettleser__topp"><i></i><i></i><i></i><span>${ADRESSE.pc}</span></div>${bilde}</div>`,
  }
}

function steg(mappe: string, s: Steg, nr: number): string {
  const tips = s.tips ? `<p class="tips"><b>Tips:</b> ${s.tips}</p>` : ''
  const tekst = `<div class="steg__tekst"><span class="nr">${nr}</span><div><p>${s.tekst}</p>${tips}</div></div>`
  if (!s.bilde) return `<section class="steg">${tekst}</section>`
  const r = ramme(mappe, s.bilde, s.enhet ?? 'pc')
  return `<section class="steg">${tekst}<div class="steg__bilde">${r.html}</div></section>`
}

/** Høyst så mange steg på en side; delene fordeles jevnt (fem blir 3 + 2, seks blir 3 + 3). */
const MAKS_PER_SIDE = 4

function sider<T>(alle: T[]): T[][] {
  const antall = Math.ceil(alle.length / MAKS_PER_SIDE)
  const per = Math.ceil(alle.length / antall)
  return Array.from({ length: antall }, (_, i) => alle.slice(i * per, (i + 1) * per))
}

export function guideHtml(mappe: string): string {
  const ikon = `data:image/svg+xml;base64,${base64(join(process.cwd(), 'public/favicon.svg'))}`
  // Hver del på egne liggende sider, med stegene i én rad per side.
  const deler = GUIDE.deler
    .map((d, i) => {
      const stegene = d.steg.map((s, j) => steg(mappe, s, j + 1))
      const del = `<span class="del__nr">Del ${i + 1}</span>`
      const delt = sider(stegene)
      const kolonner = delt[0]!.length
      return delt
        .map((rad, k) => {
          const topp = k === 0 ? `${del}<h2>${d.tittel}</h2><p class="ingress">${d.ingress}</p>` : `${del}<h2>${d.tittel} <span class="forts">(fortsatt)</span></h2>`
          return `<article class="side"><header class="del__topp">${topp}</header><div class="rad" style="--per-rad:${kolonner}">${rad.join('')}</div></article>`
        })
        .join('\n')
    })
    .join('\n')
  const merk = GUIDE.deler.flatMap((d) => d.merk ?? [])
  return `<!doctype html><html lang="nb"><head><meta charset="utf-8"><title>${escape(GUIDE.tittel)}</title><style>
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
    .rad { display: grid; grid-template-columns: repeat(var(--per-rad), 1fr); gap: 8mm; }
  .steg { display: flex; flex-direction: column; gap: 3mm; }
  .steg__tekst { display: flex; gap: 2.5mm; font-size: 10pt; line-height: 1.45; }
    .steg__tekst p { margin: 0 0 1.5mm; }
  .nr { flex: 0 0 7mm; height: 7mm; border-radius: 50%; background: var(--teal); color: #fff; font-weight: 650; display: grid; place-items: center; font-size: 9.5pt; }
  .tips { color: var(--dempet); font-size: 9pt; background: var(--teal-lys); border-radius: 2.5mm; padding: 1.8mm 3mm; }
  .tips b { color: var(--teal); }
  .steg__bilde { display: flex; justify-content: center; }
  .steg img { display: block; width: 100%; }
  .telefon { width: 100%; max-width: 54mm; border: 2mm solid #23292a; border-radius: 6.5mm; overflow: hidden; background: #fff; box-shadow: 0 1mm 3mm rgba(0,0,0,.12); }
  .telefon__topp { background: #ece7df; text-align: center; font-size: 7pt; color: var(--dempet); padding: 1.6mm 0 1.2mm; }
  .nettleser, .epost { width: 100%; max-width: 82mm; border: 1px solid #cfc6b8; border-radius: 3mm; overflow: hidden; box-shadow: 0 1mm 3mm rgba(0,0,0,.08); background: #fff; }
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
      <h1>${GUIDE.tittel}</h1>
      <p class="under">${GUIDE.undertittel}</p>
      <div>${GUIDE.innledning.map((p) => `<p>${p}</p>`).join('')}</div>
      <div class="adresser">${GUIDE.adresser.map((a) => `<div class="adresse"><span>${a.hvor}</span><strong>${a.adresse}</strong></div>`).join('')}</div>
    </div>
    <div class="forside__hoyre">
      <div class="boks"><h3>Du trenger</h3><ul>${GUIDE.trenger.map((t) => `<li>${t}</li>`).join('')}</ul></div>
      <div class="boks"><h3>Innhold</h3><ol class="innhold">${GUIDE.deler.map((d) => `<li>${d.tittel}</li>`).join('')}</ol></div>
    </div>
  </div>
  ${deler}
  <article class="side slutt"><h2>${GUIDE.avslutning.tittel}</h2><ul>${GUIDE.avslutning.punkter.map((p) => `<li>${p}</li>`).join('')}</ul>
    ${merk.length ? `<aside class="merk"><b>Viktig</b><ul>${merk.map((m) => `<li>${m}</li>`).join('')}</ul></aside>` : ''}</article>
  </body></html>`
}

/** Lager PDF-en på `ut` med siden `side`. */
export async function lagGuidePdf(side: Pw, mappe: string, ut: string): Promise<void> {
  await side.setContent(guideHtml(mappe), { waitUntil: 'load' })
  await side.evaluate(() => document.fonts.ready)
  await side.pdf({
    path: ut,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;font:8px sans-serif;color:#888;padding:0 14mm;display:flex;justify-content:space-between"><span>${escape(GUIDE.tittel)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  })
}
