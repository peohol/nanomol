-- «Påvirkning av kjøreevne»: en ny seksjon med de faste kortene «Faste
-- grenser» og «Førerkortvurdering» (#1271).
--
-- Seksjonen (`kjoreevne` i src/faginnhold/paneler.ts) står rett etter
-- «Toksisitet og forgiftning». Grensene fra forskriften og varseltrekanten fra
-- FEST vises automatisk i den og er ikke lagret på siden; her er det bare de
-- redaksjonelle kortene det gjelder:
--
-- - Hvert av de to kortene kan stå én gang per side og tilstand, som de andre
--   faste kortene. Indeksen lages på nytt med seksjonen lagt til; resten av den
--   er som før (migrasjonen `fenomenologi`).
-- - Kurateringene kjenner seksjonen (`kuratering.seksjoner()`), og
--   dekningsmatrisen får seksjonen og de to kortene som egne kontrollpunkter
--   (`kuratering.kontrollpunkter()`). En matrise som er lagret før dette, må få
--   punktene før kurateringen leveres.
--
-- Panelene og overskriftene er de samme som i paneler.ts; testene kontrollerer
-- at de stemmer.
--
-- validerer-eksisterende-rader: ingen rader har panelet «kjoreevne», som er nytt; for de andre panelene gjelder den samme regelen som indeksen som erstattes, alt håndhever.

drop index public.innholdselementer_fast_kort_idx;

create unique index innholdselementer_fast_kort_idx
  on public.innholdselementer (infoside_id, tilstand, panel, (btrim(data ->> 'tittel')))
  where elementtype = 'kinetikkort'
    and (
      panel in (
        'toksisitet_forgiftning',
        'kjoreevne',
        'graviditet_amming',
        'avhengighet_toleranse'
      )
      or (panel, btrim(data ->> 'tittel')) in (
        ('virkninger', 'Fenomenologi')
      )
    );

comment on index public.innholdselementer_fast_kort_idx is
  'De faste kortene i en seksjon står én gang per side, panel og tilstand, etter overskriften. Samme paneler og overskrifter som PANELER_MED_FASTE_KORT og erFastOverskrift i src/faginnhold/paneler.ts.';

-- Kontrollpunktene i dekningsmatrisen, som `kontrollpunkter()` i
-- src/kuratorprotokoll/dekning.ts.
create or replace function kuratering.kontrollpunkter()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'identitet',
    'viktige_data',
    'viktige_data/referanseomrade',
    'viktige_data/toksisk_omrade',
    'viktige_data/alvorlig_intoksikasjon',
    'viktige_data/halveringstid',
    'viktige_data/steady_state',
    'farmakodynamikk',
    'virkninger',
    'virkninger/Fenomenologi',
    'bivirkninger',
    'toksisitet_forgiftning',
    'toksisitet_forgiftning/Toksisk dose og eksponering',
    'toksisitet_forgiftning/Toksiske konsentrasjoner',
    'toksisitet_forgiftning/Klinisk forgiftningsbilde',
    'toksisitet_forgiftning/Alvorlige komplikasjoner',
    'toksisitet_forgiftning/Toksikokinetiske særtrekk',
    'toksisitet_forgiftning/Behandling ved forgiftning',
    'kjoreevne',
    'kjoreevne/Faste grenser',
    'kjoreevne/Førerkortvurdering',
    'indikasjon',
    'preparater',
    'dosering',
    'farmakokinetikk',
    'farmakogenetikk',
    'interaksjoner',
    'tdm',
    'laboratorieanalyser',
    'kjemiske_grunndata',
    'serumkonsentrasjoner',
    'graviditet_amming',
    'graviditet_amming/Graviditet',
    'graviditet_amming/Perinatal og neonatal påvirkning',
    'graviditet_amming/Amming',
    'graviditet_amming/Fertilitet og reproduksjon',
    'avhengighet_toleranse',
    'avhengighet_toleranse/fysiologisk_adaptasjon/Toleranseutvikling',
    'avhengighet_toleranse/fysiologisk_adaptasjon/Abstinens, seponeringssyndrom og rebound-effekter',
    'avhengighet_toleranse/laering_motivasjon/Addiksjon',
    'avhengighet_toleranse/laering_motivasjon/Lært mestringsavhengighet'
  ]
$$;

-- Seksjonene på fagsiden, som PANELREKKEFOLGE i src/faginnhold/paneler.ts.
create or replace function kuratering.seksjoner()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'identitet', 'viktige_data', 'farmakodynamikk', 'virkninger', 'bivirkninger', 'toksisitet_forgiftning', 'kjoreevne',
    'indikasjon', 'preparater', 'dosering', 'farmakokinetikk', 'farmakogenetikk', 'interaksjoner', 'tdm',
    'laboratorieanalyser', 'kjemiske_grunndata', 'serumkonsentrasjoner', 'graviditet_amming', 'avhengighet_toleranse'
  ]
$$;
