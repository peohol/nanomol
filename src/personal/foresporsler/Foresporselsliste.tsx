/**
 * Vaktforespørslene øverst i «Min plan» (#1242, docs/personal-design.md
 * «Vaktforespørsler»): de innkommende først, også for vakter utenfor
 * tidsrommet lista viser, med svarene rett der; så byttene en kan svare på mens
 * en har fri, samlet per egen vakt når flere gjelder den samme (#1258); så de
 * en selv har sendt, diskret, med status og «Trekk forespørselen». Det som er besvart eller
 * avsluttet, forsvinner (svaret står til siden forlates). I et testmiljø har
 * systemarkitekter prøvehjelpen under hver av dem (`Provehjelp`).
 */
import { useId } from 'react'
import { useRettigheter } from '../../auth/rettigheter'
import { Knapp } from '../kalender/deler'
import { Foresporselkort, Status, Utfallslinje } from './Foresporselkort'
import { useForesporsler } from './lager'
import { Provehjelp } from './Provehjelp'
import { flereBytter, perVakt, serverklokke, snart, SVAR_NA, vakten, VELG_EN, type Vaktforesporsel } from './modell'
import { useSvar, useTrekk } from './svar'
import { Riktekst } from './Vaktpille'
import './foresporsler.css'

export function Foresporselsliste({ fagmiljo }: { fagmiljo: string }) {
  const t = useForesporsler(fagmiljo)
  const svar = useSvar(fagmiljo)
  const trekk = useTrekk(fagmiljo)
  const id = useId()
  const { systemarkitekt } = useRettigheter()
  const data = t.status === 'klar' ? t.data : null
  const besvart = [...svar.utfall].filter(([, u]) => u.tone !== 'feil')
  const trukket = [...trekk.melding].filter(([, u]) => u.tone !== 'feil')
  if (!data || (!data.innkommende.length && !data.ventende.length && !data.utgaende.length && !besvart.length && !trukket.length)) return null
  const naa = serverklokke(data)
  // Databasen avviser prøvehjelpen for alle andre (`personal_vaktforesporsel_hopp`); her skjules den bare.
  const provehjelp = data.testmiljo && systemarkitekt
  const kort = (f: Vaktforesporsel, className: string, iGruppe = false) => (
    <div key={f.id} className={className} data-snart={snart(f.svarfrist, naa) ? '' : undefined}>
      <Foresporselkort
        f={f}
        tidssone={data.tidssone}
        naa={naa}
        onSvar={(x, s) => void svar.svar(x, s)}
        arbeider={svar.arbeider === f.id}
        utfall={svar.utfall.get(f.id)}
        niva={3}
        iGruppe={iGruppe}
      />
      {provehjelp && !svar.utfall.has(f.id) ? <Provehjelp fagmiljo={fagmiljo} f={f} /> : null}
    </div>
  )
  return (
    <section className="vfliste" aria-labelledby={id}>
      <h2 className="vfliste__overskrift" id={id}>
        Vaktforespørsler
      </h2>
      {data.innkommende.map((f) => kort(f, 'vfliste__inn'))}
      {perVakt(data.ventende).map((g) => {
        const [forste] = g
        if (!forste) return null
        if (g.length === 1) return kort(forste, 'vfliste__inn vfliste__inn--venter')
        return (
          <div key={forste.motpart?.oppforing ?? forste.id} className="vfliste__inn vfliste__inn--venter" role="group" aria-label={`${g.length} forslag om samme vakt`}>
            <p className="vfliste__samme">
              <strong>
                <Riktekst t={flereBytter(forste, g.length)} />
              </strong>{' '}
              {VELG_EN}
            </p>
            <p>{SVAR_NA}</p>
            {g.map((f) => kort(f, 'vfliste__forslag', true))}
          </div>
        )
      })}
      {besvart.map(([fid, u]) => (
        <Utfallslinje key={fid} utfall={u} className="vfliste__inn vfkort__utfall" />
      ))}
      {data.utgaende.length || trukket.length ? (
        <ul className="vfliste__ut" aria-label="Forespørsler du har sendt">
          {data.utgaende.map((f) => (
            <li key={f.id} className="vfliste__utrad">
              <div className="vfliste__uttekst">
                {/* I et bytte står begge vaktene i statusen. */}
                {f.art === 'bytte' ? null : (
                  <strong>
                    <Riktekst t={vakten(f, f.dato)} />
                  </strong>
                )}
                <Status f={f} tidssone={data.tidssone} naa={naa} />
                {trekk.melding.get(f.id)?.tone === 'feil' ? (
                  <span role="alert">
                    {' '}
                    <Riktekst t={trekk.melding.get(f.id)!.tekst} />
                  </span>
                ) : null}
              </div>
              <Knapp variant="kant" disabled={trekk.arbeider === f.id} onClick={() => void trekk.trekk(f)}>
                Trekk forespørselen
              </Knapp>
              {provehjelp ? <Provehjelp fagmiljo={fagmiljo} f={f} /> : null}
            </li>
          ))}
          {trukket.map(([fid, u]) => (
            <li key={fid} className="vfliste__utrad" role="status">
              <Riktekst t={u.tekst} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
