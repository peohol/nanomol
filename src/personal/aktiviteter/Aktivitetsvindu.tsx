/**
 * Vinduet for en aktivitet, fra fanen, kalenderen og forsiden (#701): en ny
 * aktivitet, en forekomst den innloggede kan endre (redigeringen), eller en
 * forekomst hen bare ser (detaljene).
 *
 * Valget holder bare identiteten (`<rot>:<opprinnelig>` og datoen den har),
 * så det som tas vare på over en oppdatering av appen, aldri er en gammel
 * kopi: forekomsten slås opp for den datoen, i lesingen for den innloggede
 * (`personal_aktiviteter`) og i administrasjonen (`personal_aktivitetsserier`,
 * som også finner en forekomst som er flyttet langt fra den opprinnelige
 * datoen), så redigeringen alltid bygger på seriens siste revisjon og
 * myndigheten nå. Den slås opp på nytt når dørklokken ringer for
 * aktivitetene eller kobles til igjen, også mens vinduet står åpent, og for
 * den innloggede og fagmiljøet (et svar for en annen vises aldri).
 *
 * - Ser den innloggede forekomsten, avgjør databasen om hen kan endre den
 *   (`kan_endre`) og hvilken rad den har (`serie`). Ellers (eieren utenfor
 *   målgruppen) må administrasjonen ha nøyaktig den forekomsten på datoen,
 *   aldri bare en slettet eller brukt identitet i en annen eiers rot.
 * - Finnes den ikke lenger for den innloggede (slettet, utenfor målgruppen,
 *   aktivitetene slått av), lukkes vinduet.
 * - Nekter databasen tilgangen (medlemskapet avsluttet), vises bare meldingen,
 *   og ingenting av det som ble vist før, og rettighetene hentes på nytt.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { aktivitetstid, type Aktivitetsadministrasjon, type Aktivitetsforekomst, type Aktivitetsserie } from '@delt/personal/aktiviteter'
import { beskrivGjentakelse } from '@delt/personal/gjentakelse'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { useProfil } from '../../auth/okt'
import { Modallag } from '../../components/Modallag'
import { useHenting } from '../../hooks/useHenting'
import type { Personalgrunnlag } from '../grunnlag'
import { KIkon } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { erMedFremover, lesMedarbeidergrunnlag } from '../medarbeidere/modell'
import { AktivitetFinnesIkke, erNektet, hentAdministrasjon, hentAktiviteter } from './api'
import type { Utfort } from './angring'
import { Aktivitetsredigering } from './Aktivitetsredigering'
import { forekomsterI } from './modell'
import { useAktivitetsklokke, useBortfalt } from './hent'
import type { Malgruppeperson } from './Malgruppevalg'
import { kategoriikon } from './visning'

/** En ny aktivitet fra en dato, eller forekomsten med identiteten `id` (`<rot>:<opprinnelig>`) som har datoen `dato`. */
export type Aktivitetsvalg = { slag: 'ny'; dato: IsoDate } | { slag: 'forekomst'; id: string; dato: IsoDate }

/** Valget for en forekomst: bare identiteten og datoen. */
export const forekomstvalg = (f: Pick<Aktivitetsforekomst, 'id' | 'dato'>): Aktivitetsvalg => ({ slag: 'forekomst', id: f.id, dato: f.dato })

/** Roten og den opprinnelige datoen i en forekomst-ID. */
export function delerAv(id: string): { rot: string; opprinnelig: IsoDate } {
  const i = id.lastIndexOf(':')
  return { rot: id.slice(0, i), opprinnelig: id.slice(i + 1) }
}

/**
 * Raden i roten som har forekomsten med den opprinnelige datoen på datoen den
 * faktisk har: den som står for seg selv, eller segmentet som regner den ut
 * (ikke et segment der den er slettet eller identiteten er brukt, `utlost`).
 * Identiteten er entydig i roten (databasens invariant), så det er høyst én.
 */
export const raden = (serier: readonly Aktivitetsserie[], rot: string, opprinnelig: IsoDate, dato: IsoDate): Aktivitetsserie | undefined =>
  serier.find((s) => s.rot === rot && forekomsterI(s, dato, dato).some((f) => f.opprinnelig === opprinnelig))

/** Stillingene og personene målgruppen kan velges blant: medarbeiderne som er med fremover. */
export function malgruppegrunnlag(grunnlag: Personalgrunnlag) {
  const g = lesMedarbeidergrunnlag(grunnlag)
  const personer: Malgruppeperson[] = g.medarbeidere.filter((m) => erMedFremover(m, g.iDag)).map((m) => ({ id: m.id, navn: m.navn }))
  return { iDag: g.iDag, stillinger: g.stillinger, personer }
}

interface Vinduprops {
  fagmiljo: string
  grunnlag: Personalgrunnlag
  valg: Aktivitetsvalg
  onEndret: () => void
  onUtfort?: Utfort
  onLukk: () => void
}

/** Det vinduet bygger på: forekomsten slik den innloggede ser den (om noen), og administrasjonen for datoene. */
interface Oppslag {
  forekomst: Aktivitetsforekomst | null
  adm: Aktivitetsadministrasjon
}

const FINNES_IKKE = Symbol('finnes ikke')

/** Databasen nekter den innloggede (medlemskapet er avsluttet): bare meldingen vises. */
interface Nektet {
  nektet: string
}

export function Aktivitetsvindu({ fagmiljo, grunnlag, valg, onEndret, onUtfort, onLukk }: Vinduprops) {
  const bruker = useProfil().id
  const id = valg.slag === 'forekomst' ? valg.id : null
  const { rot, opprinnelig } = id ? delerAv(id) : { rot: null, opprinnelig: valg.dato }
  // Ett oppslag for datoen forekomsten har: administrasjonen tar med en serie som har en forekomst flyttet dit.
  const hent = useCallback(
    (): Promise<Oppslag | Nektet | typeof FINNES_IKKE> =>
      Promise.all([id ? hentAktiviteter(fagmiljo, valg.dato, valg.dato) : Promise.resolve([]), hentAdministrasjon(fagmiljo, valg.dato, valg.dato)]).then(
        ([liste, adm]) => ({ forekomst: liste.find((f) => f.id === id) ?? null, adm }),
        (feil: unknown) =>
          feil instanceof AktivitetFinnesIkke
            ? FINNES_IKKE
            : erNektet(feil)
              ? { nektet: feil.message }
              : Promise.reject(feil),
      ),
    [fagmiljo, id, valg.dato],
  )
  const { tilstand, hentPaNytt } = useHenting(hent, bruker ? `${fagmiljo}:${bruker}` : null)
  const igjen = useCallback(() => void hentPaNytt(), [hentPaNytt])
  useAktivitetsklokke(fagmiljo, igjen)
  const mal = useMemo(() => malgruppegrunnlag(grunnlag), [grunnlag])
  const endret = useCallback(() => {
    onEndret()
    void hentPaNytt()
  }, [onEndret, hentPaNytt])
  const svar = tilstand.status === 'klar' ? tilstand.data : null
  const nektet = svar !== null && svar !== FINNES_IKKE && 'nektet' in svar ? svar.nektet : null
  const oppslag = svar !== null && svar !== FINNES_IKKE && !('nektet' in svar) ? svar : null
  const serie = oppslag && rot ? radenFor(oppslag, rot, opprinnelig, valg.dato) : undefined
  useBortfalt(nektet !== null)
  const borte = svar === FINNES_IKKE || (oppslag !== null && rot !== null && !serie && !oppslag.forekomst)
  useEffect(() => {
    if (borte) onLukk()
  }, [borte, onLukk])

  if (tilstand.status !== 'klar' || nektet !== null) {
    return (
      <Modallag apen tittel="Aktivitet" ikon="kalender" onLukk={onLukk}>
        {nektet !== null || tilstand.status === 'feil' ? (
          <p className="skjemafeil" role="alert">
            {nektet ?? (tilstand.status === 'feil' ? tilstand.melding : null)}
          </p>
        ) : (
          <p role="status">Henter aktiviteten …</p>
        )}
      </Modallag>
    )
  }
  if (borte || !oppslag) return null
  if (rot && !serie) return <Aktivitetsdetalj forekomst={oppslag.forekomst!} onLukk={onLukk} />
  const adm = oppslag.adm
  return (
    <Aktivitetsredigering
      key={serie ? `${serie.id}:${serie.revisjon}` : 'ny'}
      fagmiljo={fagmiljo}
      maal={serie ? { slag: 'forekomst', serie, opprinnelig } : { slag: 'ny', dato: valg.dato < adm.i_dag ? adm.i_dag : valg.dato }}
      iDag={adm.i_dag}
      kategorier={adm.kategorier}
      stillinger={mal.stillinger}
      personer={mal.personer}
      onEndret={endret}
      onUtfort={onUtfort}
      onLukk={onLukk}
    />
  )
}

/**
 * Raden vinduet redigerer: ser den innloggede forekomsten, avgjør databasen
 * (`kan_endre` og `serie`, den faktiske raden), ellers (eieren utenfor
 * målgruppen) den entydige raden i administrasjonen med forekomsten på
 * datoen. Uten myndighet vises bare det den innloggede ser.
 */
function radenFor({ forekomst: f, adm }: Oppslag, rot: string, opprinnelig: IsoDate, dato: IsoDate): Aktivitetsserie | undefined {
  if (!f) return raden(adm.serier, rot, opprinnelig, dato)
  return f.kan_endre ? adm.serier.find((s) => s.id === f.serie && raden([s], rot, opprinnelig, dato)) : undefined
}

/** En forekomst den innloggede ser, men ikke kan endre. */
export function Aktivitetsdetalj({ forekomst: f, onLukk }: { forekomst: Aktivitetsforekomst; onLukk: () => void }) {
  return (
    <Modallag
      apen
      tittel={f.tittel}
      ikon="kalender"
      meta={f.kategori.navn}
      onLukk={onLukk}
      fot={
        <Button variant="subtle" onClick={onLukk}>
          Lukk
        </Button>
      }
    >
      <dl className="aktivitet__detalj">
        <dt>
          <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
          <span className="kun-skjermleser">Når</span>
        </dt>
        <dd>
          {f.dato === f.sluttdato ? dato.langAar(f.dato) : `${dato.langAar(f.dato)} – ${dato.langAar(f.sluttdato)}`}, {aktivitetstid(f).toLowerCase()}
        </dd>
        {f.gjentas && (
          <>
            <dt className="kun-skjermleser">Gjentas</dt>
            <dd>{f.endret ? 'Del av en serie, endret for denne datoen' : 'Del av en serie'}</dd>
          </>
        )}
        <dt className="kun-skjermleser">Gjelder</dt>
        <dd>{f.omfang.navn}</dd>
      </dl>
      {f.beskrivelse && <p className="aktivitet__beskrivelse">{f.beskrivelse}</p>}
    </Modallag>
  )
}

/** «Hver uke på tirsdag» for en serie, eller ingenting for en enkelt aktivitet. */
export const serietekst = (start: IsoDate, regel: Parameters<typeof beskrivGjentakelse>[1] | null): string | null => (regel ? beskrivGjentakelse(start, regel) : null)
