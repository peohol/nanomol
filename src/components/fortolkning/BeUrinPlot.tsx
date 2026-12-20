import { Etikett, Klamme } from './Figurdeler'
import type { BeUrinGraf } from '../../domain/beUrinPlot'
import { formaterProsent } from '../../domain/thcPlot'

/**
 * Figuren i fortolkningen av benzoylekgonin i urin: utskillelsesprofilene som
 * prosentvis endring fra forrige prøve, og denne prøven ved d døgn, med den
 * valgte eller alle sikkerhetsmarginene. Samme tegning som THC-syremodulens.
 * Profilene og legenden står i `BeUrinProfilPlot.tsx`.
 */

/** Merknaden i stedet for figuren når endringen er for stor til å tegnes. */
export const FOR_STOR_TIL_FIGUR = 'Endringen mellom prøvene er for stor til å tegnes i figuren. Vurderingen gjelder som den står.'

/** Merknaden som står i stedet for figuren når aksene ikke kan tegnes. */
export function Figurmerknad() {
  return (
    <p className="notis" role="note">
      {FOR_STOR_TIL_FIGUR}
    </p>
  )
}

const BREDDE = 900
const HOYDE = 430
const MARG = { topp: 26, hoyre: 100, bunn: 72, venstre: 24 }

/** Et punkt for denne prøven i figuren: én margin. */
export interface Figurpunkt {
  margin: number
  prosent: number
  /** Fargen punktet har, eller den nøytrale. */
  tone?: 'gronn' | 'gul' | 'rod'
  /** Punktet med ord, i tipset og i listen under figuren. */
  tekst: string
}

/**
 * Selve figuren: aksene, profilene, forrige prøve
 * ved 0 % og denne prøven ved d med én eller alle marginene, og punktene som
 * tekst under. Fargen og streken på hver profil kommer fra `kurveklasse`.
 */
export function BeUrinFigur<R>({
  graf,
  kurveklasse,
  punkter,
  alleMarginer,
  punktliste = true,
  beskrivelse,
}: {
  graf: BeUrinGraf<R>
  kurveklasse: (kurve: BeUrinGraf<R>['kurver'][number]) => string
  punkter: Figurpunkt[]
  alleMarginer: boolean
  /** Punktene som tekst under figuren. */
  punktliste?: boolean
  beskrivelse: string
}) {
  const venstre = MARG.venstre
  const hoyre = BREDDE - MARG.hoyre
  const topp = MARG.topp
  const bunn = HOYDE - MARG.bunn
  const x = (dag: number) => venstre + (dag / graf.xMaks) * (hoyre - venstre)
  const y = (prosent: number) => topp + ((graf.yTopp - prosent) / (graf.yTopp - graf.yBunn)) * (bunn - topp)

  const { xMerker, yMerker } = graf
  const punktklasse = (p: Figurpunkt) => `thc-plot__punkt${p.tone ? ` thc-plot__punkt--${p.tone}` : ''}`

  return (
    <>
      <svg className="thc-plot__figur" viewBox={`0 0 ${BREDDE} ${HOYDE}`} role="img" aria-label={beskrivelse}>
        {yMerker.map((verdi) => (
          <g key={`y${verdi}`}>
            <line className="thc-plot__rute" x1={venstre} y1={y(verdi)} x2={hoyre} y2={y(verdi)} />
            <text className="thc-plot__verdi" x={hoyre + 12} y={y(verdi)} dominantBaseline="middle">
              {formaterProsent(verdi)}
            </text>
          </g>
        ))}
        {xMerker.map((dag) => (
          <g key={`x${dag}`}>
            <line className="thc-plot__rute" x1={x(dag)} y1={topp} x2={x(dag)} y2={bunn} />
            <text className="thc-plot__verdi" x={x(dag)} y={bunn + 26} textAnchor="middle">
              {Math.round(dag)}
            </text>
          </g>
        ))}
        {graf.kurver.map((kurve) => (
          <polyline
            key={kurve.navn}
            className={`thc-plot__kurve ${kurveklasse(kurve)}`}
            points={kurve.punkter.map((p) => `${x(p.dag).toFixed(1)},${y(p.prosent).toFixed(1)}`).join(' ')}
          />
        ))}

        <circle className="thc-plot__punkt" cx={x(0)} cy={y(0)} r={7} />
        <Etikett x={x(0) + 13} y={y(0) + (y(0) < topp + 24 ? 27 : -13)} anker="start">
          {['Forrige prøve']}
        </Etikett>

        {punkter.map((punkt) => (
          <circle key={punkt.margin} className={punktklasse(punkt)} cx={x(graf.xMaks)} cy={y(punkt.prosent)} r={7}>
            <title>{punkt.tekst}</title>
          </circle>
        ))}
        {alleMarginer ? (
          <Klamme x={x(graf.xMaks) - 12} ys={punkter.map((p) => y(p.prosent))} ovreGrense={topp} nedreGrense={bunn} />
        ) : (
          punkter.map((punkt) => {
            const py = y(punkt.prosent)
            return (
              <Etikett key={punkt.margin} x={x(graf.xMaks) - 13} y={py + (py < topp + 24 ? 27 : -13)} anker="end">
                {['Denne prøven']}
              </Etikett>
            )
          })
        )}

        <text className="thc-plot__akselnavn" x={(venstre + hoyre) / 2} y={HOYDE - 16} textAnchor="middle">
          Døgn siden forrige prøve
        </text>
      </svg>

      {punktliste && (
        <ul className="thc-marginpunkter" aria-label="Denne prøven med sikkerhetsmarginen">
          {punkter.map((punkt) => (
            <li key={punkt.margin} className="thc-marginpunkter__punkt">
              <span
                className={`thc-marginpunkter__prikk${punkt.tone ? ` thc-marginpunkter__prikk--${punkt.tone}` : ' thc-marginpunkter__prikk--noytral'}`}
                aria-hidden="true"
              />
              {punkt.tekst}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
