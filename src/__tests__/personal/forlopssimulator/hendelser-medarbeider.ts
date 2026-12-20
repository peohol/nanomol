/**
 * Forløpssimulatoren: endringene i medarbeiderne.
 *
 * - `nyansatt`: et nytt medlem (en av reservekontoene), oftest med oppstartsdato.
 * - `oppstart`: oppstartsdatoen settes, flyttes eller fjernes (lokal administrator).
 * - `deaktiver`: medlemskapet avsluttes (slik brukeradministrasjonen gjør det).
 * - `kvalifikasjon`: kvalifikasjonene for vaktene og referenten endres.
 * - `stilling`: stillingen byttes (LIS ↔ overlege) der den alltid endres (profilen).
 * - `vaktandel`: den individuelle vaktandelen endres fra i dag.
 *
 * Innmeldingen, utmeldingen og stillingen hører til brukeradministrasjonen
 * utenfor kalenderen, og gjøres her rett i databasen slik testhjelperne gjør.
 */
import { erMed, pluss } from './fasit'
import { aktive } from './hendelser-kalender'
import { hoppet, somUtfall, type Hendelsestype } from './typer'
import { ADMIN, FERIEANSVARLIGE, KOLLEGER, RESERVER, type Navn, type Verden } from './verden'

interface Medarbeidergrunnlag {
  i_dag: string
  medarbeidere: { id: string; revisjon: number; aktiv_fra: string; aktiv_til: string | null; perioder?: unknown; kvalifikasjoner?: { status: string; fra: string; til: string | null }[]; vaktandel?: { ordinary: { from: string; percent: number }[]; temporary: unknown[] } }[]
}
async function medarbeider(v: Verden, navn: Navn) {
  const id = v.medarbeider.get(navn)
  if (!id) return null
  const svar = await v.rpc(ADMIN, 'personal_grunnlag', { fagmiljo: v.F })
  if (svar.error) return null
  return (svar.data as Medarbeidergrunnlag).medarbeidere.find((m) => m.id === id) ?? null
}

const nyansatt: Hendelsestype = {
  vekt: 1,
  direkte: true,
  lag(r, k) {
    const ledige = RESERVER.filter((n) => !k.v.medarbeider.has(n))
    if (!ledige.length) return null
    return { t: 'nyansatt', navn: ledige[0], oppstart: r.sjanse(0.7) ? r.heltall(1, 30) : null }
  },
  async utfor(h, k) {
    const navn = h.navn as Navn
    if (k.v.medarbeider.has(navn)) return hoppet('finnes alt')
    const id = await k.v.leggTil(navn)
    if (!id) return { type: 'avvist', kode: 'UNNTAK', melding: 'innmeldingen ga ingen medarbeider' }
    if (h.oppstart === null) return { type: 'ok', ikkeIdempotent: true }
    const m = await medarbeider(k.v, navn)
    const svar = await k.v.rpc(ADMIN, 'personal_sett_oppstart', { fagmiljo: k.v.F, medarbeider: id, oppstart: pluss(k.bilde.iDag, h.oppstart as number), forventet_revisjon: m?.revisjon ?? 1 })
    // Innmeldingen står selv om oppstartsdatoen skulle bli avvist.
    return { type: 'ok', ikkeIdempotent: true, notat: svar.error ? `oppstartsdatoen ble avvist: ${svar.error.message}` : `oppstart ${pluss(k.bilde.iDag, h.oppstart as number)}` }
  },
}

const oppstart: Hendelsestype = {
  vekt: 1.5,
  lag(r, k) {
    const med = [...k.v.medarbeider.keys()]
    // Oftest en nyansatt; av og til en som har vært lenge (da flyttes starten forbi registreringer som står).
    const nye = med.filter((n) => (RESERVER as readonly string[]).includes(n))
    const m = nye.length && r.sjanse(0.7) ? r.velg(nye) : r.velg(med)
    return { t: 'oppstart', hvem: ADMIN, m, dager: r.sjanse(0.15) ? null : r.heltall(-5, 40) }
  },
  async utfor(h, k) {
    const m = await medarbeider(k.v, h.m as Navn)
    if (!m) return hoppet('medarbeideren finnes ikke')
    const kall = () => k.v.rpc(ADMIN, 'personal_sett_oppstart', { fagmiljo: k.v.F, medarbeider: m.id, oppstart: h.dager === null ? null : pluss(k.bilde.iDag, h.dager as number), forventet_revisjon: m.revisjon })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

const deaktiver: Hendelsestype = {
  vekt: 0.6,
  direkte: true,
  lag(r, k) {
    // Høyst tre slutter i et forløp, og aldri administratoren, de vaktplanansvarlige eller den siste ferieansvarlige.
    const sluttet = k.bilde.perioder.filter((p) => p.til !== null && p.til <= k.bilde.iDag).length
    const kan = aktive(k).filter((n) => (KOLLEGER as readonly string[]).includes(n) || (RESERVER as readonly string[]).includes(n)).filter((n) => !(FERIEANSVARLIGE as readonly string[]).includes(n))
    if (sluttet >= 3 || kan.length < 5) return null
    return { t: 'deaktiver', m: r.velg(kan) }
  },
  async utfor(h, k) {
    const navn = h.m as Navn
    const id = k.v.medarbeider.get(navn)
    if (!id || !erMed(k.bilde.perioder, id, k.bilde.iDag)) return hoppet('medarbeideren er ikke med')
    await k.v.avslutt(navn)
    return { type: 'ok', ikkeIdempotent: true }
  },
}

const KVALIFIKASJONER = ['vakt1', 'vakt2', 'referent']
const kvalifikasjon: Hendelsestype = {
  vekt: 1.5,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    return { t: 'kvalifikasjon', hvem: ADMIN, m: r.velg(folk), statuser: KVALIFIKASJONER.filter(() => r.sjanse(0.65)), foreldet: r.sjanse(0.05) }
  },
  async utfor(h, k) {
    const m = await medarbeider(k.v, h.m as Navn)
    if (!m) return hoppet('medarbeideren finnes ikke')
    const kall = () => k.v.rpc(ADMIN, 'personal_sett_kvalifikasjoner', { fagmiljo: k.v.F, medarbeider: m.id, statuser: h.statuser, forventet_revisjon: m.revisjon - (h.foreldet ? 1 : 0) })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

const stilling: Hendelsestype = {
  vekt: 0.5,
  direkte: true,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    return { t: 'stilling', m: r.velg(folk), til: r.sjanse(0.5) ? 'lis' : 'overlege' }
  },
  async utfor(h, k) {
    await k.v.sql(`update public.profiles set stilling_id = $2 where id = $1`, [k.v.konto[h.m as Navn], k.v.stilling[h.til as 'lis' | 'overlege']])
    return { type: 'ok', ikkeIdempotent: true }
  },
}

const vaktandel: Hendelsestype = {
  vekt: 1,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    return { t: 'vaktandel', hvem: ADMIN, m: r.velg(folk), prosent: r.velg([0, 50, 60, 80, 100]), fra: r.heltall(0, 30) }
  },
  async utfor(h, k) {
    const m = await medarbeider(k.v, h.m as Navn)
    if (!m) return hoppet('medarbeideren finnes ikke')
    const fra = pluss(k.bilde.iDag, h.fra as number)
    const plan = m.vaktandel ?? { ordinary: [], temporary: [] }
    const vaktandel = { ordinary: [...plan.ordinary.filter((x) => x.from < fra), { from: fra, percent: h.prosent }], temporary: plan.temporary }
    const kall = () => k.v.rpc(ADMIN, 'personal_lagre_vaktandel', { fagmiljo: k.v.F, medarbeider: m.id, vaktandel, forventet_revisjon: m.revisjon })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

export const MEDARBEIDERHENDELSER: Record<string, Hendelsestype> = { nyansatt, oppstart, deaktiver, kvalifikasjon, stilling, vaktandel }
