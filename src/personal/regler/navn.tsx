import type { StatusDefinition } from '@delt/personal/types'
import { StatusIkon } from '../kalender/deler'
import { toneKlasse } from '../kalender/visning'

/**
 * En status med ikonet i statusens tone, som i kalenderen. Som `merke` står
 * den som en pille i teksten, slik den gjør overalt i gjennomgangen av
 * endringene. Avstanden mellom ikonet og navnet er en `gap`, ikke et
 * mellomrom, så teksten er bare navnet.
 */
export function Statusnavn({ def, merke }: { def: StatusDefinition | undefined; merke?: boolean }) {
  if (!def) return <span className="personaltabell__dempet">Ukjent status</span>
  return (
    <span className={`personalregler__status ${toneKlasse(def)}${merke ? ' personalregler__merke' : ''}`}>
      <StatusIkon def={def} />
      {def.name}
    </span>
  )
}

/** En stilling som en diskret brikke i teksten. */
export function Stillingsnavn({ navn }: { navn: string }) {
  return <span className="personalregler__merke">{navn}</span>
}
