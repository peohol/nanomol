/**
 * Forløpssimulatoren: gjenoppretting fra historikken.
 *
 * `gjenopprett`: en vaktplanansvarlig eller lokal administrator åpner
 * historikken for en registrering (eller en tom dag som har hatt en), velger
 * en tidligere versjon og et omfang, og gjenoppretter. Forslaget lages av
 * appens egen historikkleser (`lesHistorikk`, `gjenoppretting`) og planlegger,
 * og lagres med `personal_gjenopprett`, slik appen gjør.
 *
 * Etterpå kontrolleres det mot tabellene: versjonen som ble valgt, står på
 * datoen (for omfanget «dag»), ingen andre medarbeidere er rørt, og
 * medarbeiderens dager utenfor tidsrommet gjenopprettingen gjelder, er som
 * før, bortsett fra dagene forhåndsvisningen selv sier fjernes.
 */
import { aktuelleOmfang, gjenoppretting, lesHistorikk, sporFor } from '@delt/personal/historikk'
import { kanLagres, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { lesRegistreringsdata } from '../../../personal/historikk/api'
import { gjenopprettingsdeler, periodekall } from '../../../personal/perioder/periodelagring'
import type { Bilde } from './bilde'
import { FLERE_GANGER, erArbeidsdag, familie, kanStaSammen, pluss } from './fasit'
import { aktivePlanleggere } from './hendelser-kalender'
import { se } from './hendelser-perioder'
import { hoppet, somUtfall, type Hendelsestype } from './typer'
import type { Navn } from './verden'

const kombinerbar = (a: string, b: string) => (familie(a) === familie(b) ? FLERE_GANGER.has(familie(a)) : kanStaSammen(a, b))

const gjenopprett: Hendelsestype = {
  vekt: 6,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length || k.bilde.loggMaks < 5) return null
    return { t: 'gjenopprett', hvem: r.velg(planleggere), nr: r.heltall(0, 500), versjon: r.heltall(1, 4), omfang: r.heltall(0, 3), valg: { andre: r.sjanse(0.6) ? 'erstatt' : 'behold', overtakelse: r.sjanse(0.5) ? 'bekreft' : 'behold' } }
  },
  async utfor(h, k) {
    const iDag = k.bilde.iDag
    const hvem = h.hvem as Navn
    // Cellene med historikk fra i dag: de som har eller har hatt en registrering (fra endringsloggen, slik oversikten viser dem).
    const celler = await k.v.sql<{ m: string; dato: string }>(
      `select distinct e.medarbeider_id as m, e.dato::text as dato from personal.endringer e where e.fagmiljo_id = $1 and e.dato between $2 and $3 order by 2, 1`,
      [k.v.F, iDag, pluss(iDag, 90)],
    )
    if (!celler.length) return hoppet('ingen historikk fra i dag')
    const c = celler.map((x) => ({ ...x, navn: k.v.navn.get(x.m) ?? '' })).sort((a, b) => a.dato.localeCompare(b.dato) || a.navn.localeCompare(b.navn))[(h.nr as number) % celler.length]!
    const svar = await k.v.rpc(hvem, 'personal_registreringshistorikk', { fagmiljo: k.v.F, medarbeider: c.m, fra: c.dato, til: c.dato })
    if (svar.error) return somUtfall(svar, { notat: 'historikken kunne ikke leses' })
    const data = lesRegistreringsdata(svar.data)
    const her = k.bilde.oppforinger.filter((r) => r.m === c.m && r.dato === c.dato).sort((a, b) => a.status.localeCompare(b.status) || a.revisjon - b.revisjon)
    const oppforing = her.length ? her[(h.nr as number) % her.length]!.id : undefined
    const hist = lesHistorikk(sporFor(data, { dato: c.dato, oppforing }, kombinerbar), { fridag: (d) => !erArbeidsdag(d), flere: (s) => FLERE_GANGER.has(familie(s)) })
    const versjoner = hist.versjoner(c.dato)
    if (versjoner.length < 2) return hoppet('ingen tidligere versjon')
    const kv = 1 + ((h.versjon as number) % (versjoner.length - 1))
    const omfangene = aktuelleOmfang(hist, versjoner, kv, c.dato, iDag)
    if (!omfangene.length) return hoppet('versjonen er lik det som står')
    const omfang = omfangene[(h.omfang as number) % omfangene.length]!
    const forslag = gjenoppretting(hist, versjoner, kv, omfang, c.dato, iDag)
    if (!forslag.operasjon) return hoppet('ingenting å gjenopprette (statusen fra en aktivitet eller likt)')
    const fra = forslag.merke.fra < c.dato ? forslag.merke.fra : c.dato
    const til = forslag.merke.til ?? pluss(fra, 120)
    const s = await se(k.v, hvem, pluss(fra, -45), pluss(til > c.dato ? til : c.dato, 45))
    let plan: Periodeplan
    try {
      plan = s.plan(forslag.operasjon, forslag.valg)
      if (plan.trengerValg.length) plan = s.plan(forslag.operasjon, { ...forslag.valg, ...Object.fromEntries(plan.trengerValg.map((x) => [x, (h.valg as Periodevalg)[x] ?? 'ny'])) } as Periodevalg)
    } catch (e) {
      return { type: 'hoppet', kode: 'PLAN', notat: `planleggeren kastet: ${(e as Error).message.slice(0, 160)}` }
    }
    if (plan.sperret.length) return hoppet(`appen sperrer: ${plan.sperret[0]!.grunn}`)
    if (!kanLagres(plan)) return hoppet('planen kan ikke lagres')
    let deler: unknown
    try {
      const { erstatning } = await import('../../../personal/kalender/kladdmodell')
      const versjon = new Map(s.rader.map((o) => [o.id, { revisjon: o.revisjon, ...(o.fritak_revisjon !== undefined ? { fritakRevisjon: o.fritak_revisjon } : {}) }]))
      const kilde = { versjon: (e: { id: string }) => versjon.get(e.id), erstatter: erstatning(s.state, (e) => versjon.get(e.id)?.revisjon, () => new Error('Ikke hentet.')) }
      deler = gjenopprettingsdeler(plan.endringer, plan.endringer.map((e) => periodekall(e, kilde)), plan.valg)
    } catch (e) {
      return hoppet(`kallet kunne ikke lages: ${(e as Error).message.slice(0, 120)}`)
    }
    const send = () => k.v.rpc(hvem, 'personal_gjenopprett', { fagmiljo: k.v.F, endringer: deler, gjenoppretting: forslag.merke })
    const maal = forslag.maal
    const maaldag = maal?.dager.find((d) => d.dato === c.dato)
    const andre = (b: Bilde) => JSON.stringify(b.oppforinger.filter((r) => r.m !== c.m).map((r) => [r.id, r.status, r.fra, r.til, r.merknad, r.dato]))
    // Medarbeiderens dager utenfor tidsrommet, hver med det som står der.
    const innenfor = (d: string) => d >= forslag.merke.fra && (forslag.merke.til === undefined || d <= forslag.merke.til)
    const utenfor = (b: Bilde) => {
      const dager = new Map<string, string[]>()
      for (const r of b.oppforinger) if (r.m === c.m && !innenfor(r.dato)) dager.set(r.dato, [...(dager.get(r.dato) ?? []), JSON.stringify([r.status, r.fra, r.til, r.merknad])].sort())
      return dager
    }
    // Det forhåndsvisningen selv sier skjer utenfor: dagene registreringen har fått siden, som fjernes (`fjernes`, og
    // `mister` i planen), og fridagene som følger arbeidsdagen de henger på (helgen går med når fredagen tas ut, #1109).
    const varslet = new Set([...forslag.fjernes, ...(plan.gjenoppretting?.mister ?? [])])
    const berort = (d: string) => innenfor(d) || varslet.has(d)
    const nabo = (d: string, steg: 1 | -1) => {
      let x = pluss(d, steg)
      for (let i = 0; i < 14 && !erArbeidsdag(x); i++) x = pluss(x, steg)
      return x
    }
    const ventet = (d: string) => berort(d) || (!erArbeidsdag(d) && (berort(nabo(d, -1)) || berort(nabo(d, 1))))
    return somUtfall(await send(), {
      gjenta: send,
      notat: `${omfang} ${k.v.navn.get(c.m)} ${c.dato}: ${maal ? maal.status : 'ingen registrering'} (versjon ${kv} av ${versjoner.length - 1})${plan.trengerValg.length ? ` valg ${JSON.stringify(plan.valg)}` : ''}`,
      etterkontroll: (for_, etter) => {
        const brudd: string[] = []
        const celle = etter.oppforinger.filter((r) => r.m === c.m && r.dato === c.dato)
        // Vaktene kan ligge i kladden etterpå (etter publisert omfang), og kontrolleres ikke her.
        const vakt = (st: string) => st === 'vakt1' || st === 'vakt2' || st === 'referent'
        if (omfang === 'dag' && maal && maaldag && !vakt(maal.status)) {
          const funnet = celle.find((r) => r.status === maal.status && (r.fra ?? null) === (maaldag.tid?.start ?? null) && (r.merknad ?? null) === (maaldag.merknad ?? null))
          if (!funnet) brudd.push(`gjenopprettingen av ${maal.status}${maaldag.tid ? ` kl. ${maaldag.tid.start}` : ''}${maaldag.merknad ? ` «${maaldag.merknad}»` : ''} for ${k.v.navn.get(c.m)} ${c.dato} ble lagret, men datoen har ${celle.map((r) => `${r.status}${r.fra !== null ? ` kl. ${r.fra}` : ''}${r.merknad ? ` «${r.merknad}»` : ''}`).join(', ') || 'ingen registrering'}`)
        }
        if (omfang === 'dag' && !maal && forslag.naa && !vakt(forslag.naa.status) && celle.some((r) => r.status === forslag.naa!.status && r.id === oppforing))
          brudd.push(`gjenopprettingen til «ingen registrering» for ${k.v.navn.get(c.m)} ${c.dato} ble lagret, men ${forslag.naa.status} står`)
        if (andre(for_) !== andre(etter) && !plan.overtakelser.length) brudd.push(`gjenopprettingen for ${k.v.navn.get(c.m)} endret registreringer hos andre medarbeidere`)
        const [da, naa] = [utenfor(for_), utenfor(etter)]
        const uventet = [...new Set([...da.keys(), ...naa.keys()])].filter((d) => JSON.stringify(da.get(d)) !== JSON.stringify(naa.get(d)) && !ventet(d)).sort()
        if (uventet.length) brudd.push(`gjenopprettingen (${forslag.merke.fra}–${forslag.merke.til ?? '∞'}) endret medarbeiderens registreringer utenfor tidsrommet, uten at forhåndsvisningen sa det: ${uventet.slice(0, 5).join(', ')}`)
        if (etter.gjenopprettinger !== for_.gjenopprettinger + 1) brudd.push('gjenopprettingen ble ikke ført i personal.gjenopprettinger')
        return brudd
      },
    })
  },
}

export const HISTORIKKHENDELSER: Record<string, Hendelsestype> = { gjenopprett }
