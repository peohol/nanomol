import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useAnalyttkatalog } from '../../katalog/Analyttkatalogkilde'
import type { Formatspenn } from '../../nanomeldinger/modell'
import { kortAdresse, tekstbiter, type Tekstbit } from '../../nanomeldinger/tekst'
import { useStoffregisterkilde } from '../../stoffregister/Stoffregisterkilde'
import { Ikon } from '../ikon/Ikon'
import { internlenke, type Lenkekilder } from './nanovisning'

const Kilder = createContext<Lenkekilder | null>(null)

/**
 * Det lenkene til Nanomol selv får navn fra, hentet én gang for hele
 * samtalen: stoffregisteret og analyttene leseren alt har i appen.
 */
export function Nanolenkekilder({ children }: { children: ReactNode }) {
  const register = useStoffregisterkilde()?.register ?? null
  const katalog = useAnalyttkatalog()
  const kilder = useMemo<Lenkekilder>(() => ({ her: window.location.origin, register, katalog }), [register, katalog])
  return <Kilder.Provider value={kilder}>{children}</Kilder.Provider>
}

function Lenke({ bit, kilder }: { bit: Tekstbit & { url: string }; kilder: Lenkekilder | null }) {
  const intern = kilder ? internlenke(bit.url, kilder) : null
  if (intern) {
    // I appen: leseren blir på adressen hen er på, og stedet står med navnet sitt når leseren har det.
    const navngitt = bit.utskrevet && intern.navn !== null
    return (
      <a className="nanotekst__lenke" href={intern.til} data-intern="" title={navngitt ? undefined : (intern.navn ?? undefined)}>
        {navngitt && intern.ikon && <Ikon navn={intern.ikon} className="nanotekst__lenkeikon" />}
        {navngitt ? intern.navn : bit.utskrevet ? kortAdresse(bit.url) : bit.tekst}
      </a>
    )
  }
  return (
    <a className="nanotekst__lenke" href={bit.url} target="_blank" rel="noopener noreferrer nofollow" title={bit.utskrevet ? undefined : bit.url}>
      {bit.utskrevet ? kortAdresse(bit.url) : bit.tekst}
    </a>
  )
}

/**
 * Teksten i en nanomelding (docs/nanomeldinger.md, «Teksten»). Alt tegnes som
 * tekstnoder i fire slags elementer (fet, kursiv, gjennomstreket og lenke);
 * ingenting fra meldingen blir HTML. Adresser blir lenker uten
 * forhåndsvisning: ut av appen i en ny fane, og i appen med navnet på
 * fagsiden, verktøyet eller fortolkningen når leseren selv har det.
 */
export function Nanotekst({ tekst, format }: { tekst: string; format: readonly Formatspenn[] }) {
  const kilder = useContext(Kilder)
  const biter = useMemo(() => tekstbiter(tekst, format), [tekst, format])
  return (
    <>
      {biter.map((bit, i) => {
        let innhold: ReactNode = bit.url ? <Lenke bit={{ ...bit, url: bit.url }} kilder={kilder} /> : bit.tekst
        if (bit.strek) innhold = <s>{innhold}</s>
        if (bit.kursiv) innhold = <em>{innhold}</em>
        if (bit.fet) innhold = <strong>{innhold}</strong>
        return <span key={i}>{innhold}</span>
      })}
    </>
  )
}
