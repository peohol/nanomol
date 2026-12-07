-- Bivirkninger for fagsiden «enalapril» fra Enalapril Krka – preparatomtale (SPC).
-- Laget av scripts/lag-bivirkningsimport.ts fra importfila; se docs/bivirkninger.md.
select intern.endring_start('claude-monografkurator', '20261207132444_enalapril_krka_bivirkninger.sql', 'Bivirkninger lagt inn fra Enalapril Krka – preparatomtale (SPC)');
select bivirkninger.importer($import${
  "format": "ousfar-bivirkninger/1",
  "stoff": "enalapril",
  "kilde": {
    "nokkel": "enalapril-krka-tabletter",
    "type": "spc",
    "tittel": "Enalapril Krka – preparatomtale (SPC)",
    "preparat": "Enalapril Krka 5 mg, 10 mg og 20 mg tabletter",
    "innehaver": "KRKA, d.d., Novo mesto",
    "revisjonsdato": "2026-03-01",
    "lenke": "https://produktinformasjon.legemiddelsok.no/preparatomtaler/04-3118.pdf",
    "kontrollert": "2026-12-07",
    "kontrollert_av": "claude-monografkurator",
    "importert_av": "claude-monografkurator",
    "merknad": "Tabellen i pkt. 4.8, s. 10-12, er importert etter originalordlyden. Orddeling over linjeskift er satt sammen igjen. Tre celler der tabellen deler en setning over flere komma, er ført som ett begrep hver, slik preparatomtalen mener dem: angioodem-oppforingen under Vanlige i hud, hjerteinfarkt-oppforingen under Mindre vanlige i hjerte, og symptomkomplekset under Ikke kjent i hud. Fotnoten til hjerteinfarkt-oppforingen star ved bivirkningen."
  },
  "organsystemer": [
    {
      "organsystem": "blod_lymfe",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "anemi (inkludert aplastisk og hemolytisk)"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "nøytropeni",
            "redusert hemoglobin",
            "redusert hematokrit",
            "trombocytopeni",
            "agranulocytose",
            "benmargsdepresjon",
            "pancytopeni",
            "lymfadenopati",
            "autoimmune sykdommer"
          ]
        }
      ]
    },
    {
      "organsystem": "endokrine",
      "frekvenser": [
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "syndrom med uhensiktsmessig sekresjon av antidiuretisk hormon (SIADH)"
          ]
        }
      ]
    },
    {
      "organsystem": "stoffskifte",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "hypoglykemi (se pkt. 4.4)"
          ]
        }
      ]
    },
    {
      "organsystem": "psykiatriske",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "depresjon"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "forvirring",
            "insomnia",
            "nervøsitet"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "drømmeforstyrrelser",
            "søvnforstyrrelser"
          ]
        }
      ]
    },
    {
      "organsystem": "nevrologiske",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "hodepine",
            "synkope",
            "smaksforstyrrelser"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "somnolens",
            "parestesi",
            "vertigo"
          ]
        }
      ]
    },
    {
      "organsystem": "oye",
      "frekvenser": [
        {
          "frekvens": "svaert_vanlige",
          "bivirkninger": [
            "tåkesyn"
          ]
        }
      ]
    },
    {
      "organsystem": "ore_labyrint",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "tinnitus"
          ]
        }
      ]
    },
    {
      "organsystem": "hjerte",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "brystsmerter",
            "rytmeforstyrrelser",
            "angina pectoris",
            "takykardi"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "palpitasjoner",
            {
              "tekst": "hjerteinfarkt eller cerebrovaskulær hendelse, muligens sekundært til uttalt hypotensjon hos høyrisikopasienter (se pkt. 4.4)",
              "fotnote": "Insidensgrad var sammenlignbar med den i placebo- og aktiv kontrollgruppene i kliniske studier."
            }
          ]
        }
      ]
    },
    {
      "organsystem": "kar",
      "frekvenser": [
        {
          "frekvens": "svaert_vanlige",
          "bivirkninger": [
            "svimmelhet"
          ]
        },
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "hypotensjon (inkludert ortostatisk hypotensjon)"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "rødming",
            "ortostatisk hypotensjon"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Raynaud’s fenomen"
          ]
        }
      ]
    },
    {
      "organsystem": "respirasjon",
      "frekvenser": [
        {
          "frekvens": "svaert_vanlige",
          "bivirkninger": [
            "hoste"
          ]
        },
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "dyspné"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "rhinorré",
            "sår hals og heshet",
            "bronkospasme/astma"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "lungeinfiltrater",
            "rhinitt",
            "allergisk alveolitt/eosinofil pneumoni"
          ]
        }
      ]
    },
    {
      "organsystem": "gastrointestinale",
      "frekvenser": [
        {
          "frekvens": "svaert_vanlige",
          "bivirkninger": [
            "kvalme"
          ]
        },
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "diaré",
            "abdominalsmerter"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "ileus",
            "pankreatitt",
            "oppkast",
            "dyspepsi",
            "forstoppelse",
            "anoreksi",
            "mageirritasjon",
            "munntørrhet",
            "magesår"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "stomatitt/aftøs ulcerasjon",
            "glossitt"
          ]
        },
        {
          "frekvens": "svaert_sjeldne",
          "bivirkninger": [
            "intestinalt angioødem"
          ]
        }
      ]
    },
    {
      "organsystem": "lever_galle",
      "frekvenser": [
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "leversvikt",
            "hepatocellulær eller kolestatisk hepatitt",
            "hepatitt inkludert nekrose",
            "kolestase (inkludert gulsott)"
          ]
        }
      ]
    },
    {
      "organsystem": "hud",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "utslett",
            "overfølsomhet/angioødem: angioødem i ansiktet, ekstremiteter, lepper, tunge, glottis og/eller larynks er rapportert (se pkt. 4.4)"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "diaforese",
            "pruritus",
            "urtikaria",
            "alopesi"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "erythema multiforme",
            "Stevens-Johnsons syndrom",
            "eksfoliativ dermatitt",
            "toksisk epidermal nekrolyse",
            "pemfigus",
            "erytrodermi"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "det er rapportert om et symptomkompleks som kan inkludere noen eller alle de følgende symptomene: feber, serositt, vaskulitt, myalgi/myositt, artralgi/artritt, positiv test på ANA, forhøyet ESR, eosinofili og leukocytose",
            "utslett, fotosensibilisering eller andre dermatologiske manifestasjoner kan forekomme"
          ]
        }
      ]
    },
    {
      "organsystem": "muskel_skjelett",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "muskelkramper"
          ]
        }
      ]
    },
    {
      "organsystem": "nyre_urinveier",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "nedsatt nyrefunksjon",
            "nyresvikt",
            "proteinuri"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "oliguri"
          ]
        }
      ]
    },
    {
      "organsystem": "kjonnsorganer_bryst",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "impotens"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "gynekomasti"
          ]
        }
      ]
    },
    {
      "organsystem": "generelle",
      "frekvenser": [
        {
          "frekvens": "svaert_vanlige",
          "bivirkninger": [
            "asteni"
          ]
        },
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "fatigue"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "malaise",
            "feber"
          ]
        }
      ]
    },
    {
      "organsystem": "undersokelser",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "hyperkalemi",
            "forhøyede verdier av serumkreatinin"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "forhøyet serumurea",
            "hyponatremi"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "forhøyede leverenzymer og serumbilirubin"
          ]
        }
      ]
    }
  ]
}$import$::jsonb);