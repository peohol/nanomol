/**
 * Vinduet for en aktivitet, fra fanen, kalenderen og forsiden (#701): en ny
 * aktivitet, en forekomst den innloggede kan endre (redigeringen), eller en
 * forekomst hen bare ser (detaljene). Serien og kategoriene hentes fra
 * administrasjonen (`personal_aktivitetsserier`) for dagen, så redigeringen
 * alltid bygger på seriens siste revisjon; etter en avvisning hentes den på
 * nytt.
 */
import { useCallback, useMemo } from 'react'
import { aktivitetstid, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { beskrivGjentakelse } from '@delt/personal/gjentakelse'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { useHenting } from '../../hooks/useHenting'
import type { Personalgrunnlag } from '../grunnlag'
import { KIkon } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { erMedFremover, lesMedarbeidergrunnlag } from '../medarbeidere/modell'
import { hentAdministrasjon } from './api'
import { Aktivitetsredigering } from './Aktivitetsredigering'
import type { Malgruppeperson } from './Malgruppevalg'
import { kategoriikon } from './visning'

export type Aktivitetsvalg = { slag: 'ny'; dato: IsoDate } | { slag: 'forekomst'; forekomst: Aktivitetsforekomst }

/** Stillingene og personene målgruppen kan velges blant: medarbeiderne som er med fremover. */
export function malgruppegrunnlag(grunnlag: Personalgrunnlag) {
  const g = lesMedarbeidergrunnlag(grunnlag)
  const personer: Malgruppeperson[] = g.medarbeidere.filter((m) => erMedFremover(m, g.iDag)).map((m) => ({ id: m.id, navn: m.navn }))
  return { iDag: g.iDag, stillinger: g.stillinger, personer }
}

export function Aktivitetsvindu({
  fagmiljo,
  grunnlag,
  valg,
  onEndret,
  onLukk,
}: {
  fagmiljo: string
  grunnlag: Personalgrunnlag
  valg: Aktivitetsvalg
  onEndret: () => void
  onLukk: () => void
}) {
  const f = valg.slag === 'forekomst' ? valg.forekomst : null
  if (f && !f.kan_endre) return <Aktivitetsdetalj forekomst={f} onLukk={onLukk} />
  return <Redigering fagmiljo={fagmiljo} grunnlag={grunnlag} valg={valg} onEndret={onEndret} onLukk={onLukk} />
}

function Redigering({
  fagmiljo,
  grunnlag,
  valg,
  onEndret,
  onLukk,
}: {
  fagmiljo: string
  grunnlag: Personalgrunnlag
  valg: Aktivitetsvalg
  onEndret: () => void
  onLukk: () => void
}) {
  const fra = valg.slag === 'ny' ? valg.dato : valg.forekomst.opprinnelig! < valg.forekomst.dato ? valg.forekomst.opprinnelig! : valg.forekomst.dato
  const til = valg.slag === 'ny' ? valg.dato : valg.forekomst.opprinnelig! > valg.forekomst.dato ? valg.forekomst.opprinnelig! : valg.forekomst.dato
  const hent = useCallback(() => hentAdministrasjon(fagmiljo, fra, til), [fagmiljo, fra, til])
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  const mal = useMemo(() => malgruppegrunnlag(grunnlag), [grunnlag])
  const endret = useCallback(() => {
    onEndret()
    void hentPaNytt()
  }, [onEndret, hentPaNytt])
  if (tilstand.status !== 'klar') {
    return (
      <Modallag apen tittel="Aktivitet" ikon="kalender" onLukk={onLukk}>
        {tilstand.status === 'feil' ? (
          <p className="skjemafeil" role="alert">
            {tilstand.melding}
          </p>
        ) : (
          <p role="status">Henter aktiviteten …</p>
        )}
      </Modallag>
    )
  }
  const adm = tilstand.data
  const serie = valg.slag === 'forekomst' ? adm.serier.find((s) => s.id === valg.forekomst.serie) : undefined
  if (valg.slag === 'forekomst' && !serie) {
    return (
      <Modallag apen tittel="Aktivitet" ikon="kalender" onLukk={onLukk}>
        <p className="notis">Aktiviteten er endret eller slettet siden den ble vist.</p>
      </Modallag>
    )
  }
  return (
    <Aktivitetsredigering
      key={serie ? `${serie.id}:${serie.revisjon}` : 'ny'}
      fagmiljo={fagmiljo}
      maal={serie && valg.slag === 'forekomst' ? { slag: 'forekomst', serie, opprinnelig: valg.forekomst.opprinnelig! } : { slag: 'ny', dato: fra < adm.i_dag ? adm.i_dag : fra }}
      iDag={adm.i_dag}
      kategorier={adm.kategorier}
      stillinger={mal.stillinger}
      personer={mal.personer}
      onEndret={endret}
      onLukk={onLukk}
    />
  )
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
