/**
 * Et lite rutenett for flyttetestene: personer i rader, datoer i kolonner,
 * med de samme data-attributtene som visningene setter (`cellehandlinger.ts`),
 * og en «Flytt»-knapp for hver registrering. Bare syntetiske medarbeidere.
 */
import { screen } from '@testing-library/react'
import { entryAt } from '@delt/personal/rules'
import type { PlannerState } from '@delt/personal/types'
import { useFlytting } from '../../personal/kalender/flytting/Flytting'

export function Rutenett({
  state,
  folk,
  datoer,
  onApne,
}: {
  state: PlannerState
  folk: readonly string[]
  datoer: readonly string[]
  /** Cellens egen handling (boblen), som et klikk uten drag går videre til. */
  onApne?: (entryId: string) => void
}) {
  const { start, aktiv } = useFlytting()
  return (
    <>
      <table data-aktiv={aktiv ?? ''}>
        <tbody>
          {folk.map((p) => (
            <tr key={p}>
              {datoer.map((dag) => {
                const e = entryAt(state, p, dag)
                return (
                  <td key={dag} data-testid={`${p}|${dag}`} data-mal-dato={dag} data-mal-person={p} data-flytt-tom={e ? undefined : ''}>
                    {e ? (
                      <button type="button" data-flytt={e.id} onClick={() => onApne?.(e.id)}>
                        {e.statusId}
                      </button>
                    ) : null}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {state.entries.map((e) => (
        <button key={e.id} type="button" onClick={() => start(e.id)}>
          Flytt {e.personId} {e.date}
        </button>
      ))}
    </>
  )
}

export const celle = (p: string, dag: string) => screen.getByTestId(`${p}|${dag}`)
