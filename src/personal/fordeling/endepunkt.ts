/**
 * Serverendepunktet for det automatiske forslaget (`POST /api/personal-fordeling`,
 * P4c, docs/personal.md §8.7). Fordelingen kjøres her og ikke i nettleseren,
 * fordi den bruker vaktfritaket, som vaktplanansvarlig ikke skal se
 * (A-FRI-04), og her og ikke i en Edge-funksjon, fordi et forslag for et helt
 * år tar flere sekunder.
 *
 * Rekkefølgen er den samme som i Edge-funksjonene (`supabase/functions/_edge/kontekst.ts`):
 *
 *  1. den innloggede autentiseres med sitt eget token hos Supabase Auth;
 *  2. rollen slås opp som den innloggede (`personal_grunnlag`): bare den som
 *     redigerer kalenderen, får lage forslag;
 *  3. det som er sendt inn, kontrolleres (perioden, modusen, tillatelsen og
 *     revisjonen av kladden brukeren så);
 *  4. først da brukes tjenesterollen, mot to funksjoner som bare den når, og
 *     som kontrollerer rollen på nytt som den innloggede
 *     (`personal_fordelingsgrunnlag` og `personal_lagre_forslag`).
 *
 * Det samme endepunktet gir vaktbelastningen (P4d, `belastning.ts`), fra
 * det samme grunnlaget og etter den samme rekkefølgen. Den tidligere
 * vurderingen av en enkelt plass («Vis vurdering») er tatt bort fra
 * appen (#672); fordelingen forklares samlet i fanen Vaktfordeling, og
 * motorens egen vurdering (`assessSlots`) prøves i testene.
 *
 * Kladden må være den brukeren så (`forventetRevisjon`, null uten kladd), både
 * før beregningen og ved lagringen, så et forslag aldri lydløst erstatter en
 * annens nyere arbeid i kladden (A-PUB-10). Nettleseren får kladden slik
 * databasen lagret den, og forslaget etter lesemodellen (`proposalView`) for
 * rollen ved lagringen, aldri grunnlaget med fritaket (K-DAT-1, K-TIL-7). Den hemmelige
 * nøkkelen leses fra miljøet her og forlater aldri serveren.
 */
import { allocationPeriodError, checkWorkloadPeriod, type AllocationMode, type AllocationRequest } from '@delt/personal/allocation'
import { DomainError } from '@delt/personal/commands'
import { isIsoDate } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { can, isRole } from '@delt/personal/permissions'
import { bearer, svar, type Miljo } from '../../server/tilgang'
import { Avvist, kall, supabaseoppsett, UUID, type Serveroppsett } from '../server/rpc'
import { byggTilstand, lesKalendergrunnlag, objekt } from '../kalender/data'
import { grunnlagstidsrom, lagForslag, lesFordelingsgrunnlag } from './forslag'
import { lagBelastning } from './belastning'

/** Det endepunktet trenger utenfra (felles for Personals serverendepunkter). Byttes ut i testene. */
export type Fordelingsoppsett = Serveroppsett

const MODUSER: readonly AllocationMode[] = ['repair', 'new']

/** Kladden er en annen enn den brukeren så da forslaget ble bestilt. */
export const KLADD_ANNEN = 'Kladden er endret siden du så den. Se over kladden og lag forslaget på nytt.'

/** Handlingene endepunktet tar imot; tilgangsmatrisen prøver hver av dem. */
export const HANDLINGER = ['forslag', 'belastning'] as const

/** Det nettleseren ber om: et forslag på kladden brukeren så, eller vaktbelastningen. */
type Foresporsel = (
  | { handling: 'forslag'; fagmiljo: string; request: AllocationRequest; forventetRevisjon: number | null }
  | { handling: 'belastning'; fagmiljo: string; fra: IsoDate; til: IsoDate }
) & { handling: Handling }
type Handling = (typeof HANDLINGER)[number]

async function lesForesporsel(foresporsel: Request): Promise<Foresporsel> {
  const o = objekt(await foresporsel.json().catch(() => null))
  const { fagmiljo, handling = 'forslag', fra, til } = o
  if (typeof fagmiljo !== 'string' || !UUID.test(fagmiljo)) throw new Avvist(400, 'Ukjent fagmiljø.')
  if (!(HANDLINGER as readonly unknown[]).includes(handling)) throw new Avvist(400, 'Ukjent forespørsel.')
  if (!isIsoDate(fra) || !isIsoDate(til)) throw new Avvist(400, 'Perioden må ha en start og en slutt.')
  if (handling === 'belastning') return { handling, fagmiljo, fra, til }
  const { modus, tillatPublisert } = o
  if (!MODUSER.includes(modus as AllocationMode)) throw new Avvist(400, 'Ukjent modus for forslaget.')
  if (tillatPublisert !== undefined && typeof tillatPublisert !== 'boolean') throw new Avvist(400, 'Ukjent tillatelse.')
  const { forventetRevisjon } = o
  if (forventetRevisjon !== null && !(Number.isSafeInteger(forventetRevisjon) && (forventetRevisjon as number) > 0)) throw new Avvist(400, 'Ukjent revisjon av kladden.')
  return {
    handling: 'forslag',
    fagmiljo,
    request: { from: fra, to: til, mode: modus as AllocationMode, allowPublished: tillatPublisert === true },
    forventetRevisjon: forventetRevisjon as number | null,
  }
}

/**
 * «Lag forslag» og «Oppdater forslaget» (lager forslaget for perioden og
 * legger det i kladden), og vaktbelastningen.
 */
export async function behandleFordeling(foresporsel: Request, miljo: Miljo, oppsett: Fordelingsoppsett = supabaseoppsett(miljo)): Promise<Response> {
  try {
    if (foresporsel.method !== 'POST') throw new Avvist(405, 'Ukjent forespørsel.')
    const token = bearer(foresporsel)
    const bruker = token ? await oppsett.innlogget(token).catch(() => null) : null
    if (!token || !bruker) throw new Avvist(401, 'Du er ikke logget inn.')
    const f = await lesForesporsel(foresporsel)
    const { fagmiljo } = f

    // Rollen, som den innloggede.
    const somBruker = oppsett.somBruker(token)
    const g = objekt(await kall(somBruker, 'personal_grunnlag', { fagmiljo }))
    if (!isRole(g.rolle) || !can(g.rolle, 'editCalendar')) throw new Avvist(403, 'Rollen din i kalenderen gir ikke tilgang til dette.')
    const kg = lesKalendergrunnlag({ rolle: g.rolle, svar: g }, fagmiljo)
    const tom = byggTilstand(kg, [])
    // De gjentakende statusene skrives frem til horisonten nå, ikke først når pg_cron kommer til
    // det, og et forslag forbi det som faktisk står, avvises (docs/personal-aktiviteter.md §9.4):
    // her først, før grunnlaget leses, og så mot dekningen i grunnlaget.
    const dekning = f.handling === 'forslag' ? objekt(await kall(somBruker, 'personal_seriedekning', { fagmiljo })).dekning : null
    const seriedekning = typeof dekning === 'string' && isIsoDate(dekning) ? dekning : null

    // Tidsrommet grunnlaget leses for, kontrollert før tjenesterollen brukes.
    const belastningsrom = f.handling === 'belastning' ? { fra: f.fra, til: f.til } : null
    const tidsromFor = (request: AllocationRequest | null) => {
      if (!request) {
        if (!belastningsrom) throw new Error('Forespørselen mangler et tidsrom.')
        const feil = checkWorkloadPeriod(belastningsrom.fra, belastningsrom.til)
        if (feil) throw new Avvist(422, feil)
        return belastningsrom
      }
      const periodefeil = allocationPeriodError(request.from, request.to, kg.iDag, seriedekning)
      if (periodefeil) throw new Avvist(422, periodefeil)
      return grunnlagstidsrom(tom, request, kg.iDag)
    }
    const request: AllocationRequest | null = f.handling === 'forslag' ? f.request : null

    // Først nå tjenesterollen, for den samme brukeren.
    const tjeneste = oppsett.tjeneste()
    if (!tjeneste) throw new Error('Den hemmelige nøkkelen mangler i miljøet.')
    const grunnlag = lesFordelingsgrunnlag(await kall(tjeneste, 'personal_fordelingsgrunnlag', { fagmiljo, bruker, ...tidsromFor(request) }), fagmiljo)
    if (f.handling === 'belastning') return svar(200, { belastning: lagBelastning(grunnlag, f.fra, f.til) })

    // Dekningen i grunnlaget selv (i avtrykket, så lagringen og publiseringen avviser forslaget om den
    // endres): en serie laget etter spørringen over, er med her.
    const seriefeil = allocationPeriodError(f.request.from, f.request.to, kg.iDag, grunnlag.seriedekning)
    if (seriefeil) throw new Avvist(422, seriefeil)
    // Kladden brukeren så, før beregningen; lagringen kontrollerer det samme igjen, under låsen.
    if ((grunnlag.kladd.kladd?.revisjon ?? null) !== f.forventetRevisjon) throw new Avvist(409, KLADD_ANNEN, true)
    const { lagring, visning } = lagForslag(grunnlag, f.request)
    const { rolle, ...kladd } = objekt(
      await kall(tjeneste, 'personal_lagre_forslag', {
        fagmiljo,
        bruker,
        forventet_revisjon: f.forventetRevisjon,
        endringer: lagring.endringer,
        forslag: lagring.forslag,
        avtrykk: lagring.avtrykk,
      }),
    )
    // Etter rollen ved lagringen: den kan være lavere enn da grunnlaget ble lest.
    if (!isRole(rolle) || !can(rolle, 'editCalendar')) throw new Error('Lagringen ga ingen rolle.')
    return svar(200, { kladd, forslag: visning(rolle) })
  } catch (e) {
    if (e instanceof Avvist) return svar(e.status, { feil: e.message, ...(e.konflikt ? { konflikt: true } : {}) })
    if (e instanceof DomainError) return svar(422, { feil: e.message })
    // Uventet: bare meldingen i loggen, aldri grunnlaget, forslaget eller belastningen.
    console.error('Uventet feil i fordelingen:', e instanceof Error ? e.message : 'ukjent')
    return svar(500, { feil: 'Noe gikk galt. Prøv igjen.' })
  }
}
