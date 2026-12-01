# CLAUDE.md – Baba Bot

Inkoopbot voor trading cards (BabaYan Enterprise). Lees `PLAN.md` voor de architectuur, het datamodel en de fasering. Werk fase voor fase en stop na elke fase voor review.

## Harde regels
- **Geen bod zonder menselijke goedkeuring.** Een uitgaand bod kan alleen ontstaan vanuit een `approve`-actie van een ingelogde gebruiker. De enige uitzondering is de automatische afwijzing onder de drempel, en die is uit te zetten.
- **Geen echte berichten versturen en geen betaalde API's aanroepen** (Claude live, prijsbronnen) zonder bevestiging van de gebruiker. Voor eval-runs met de Claude API is tot €5 per run goedgekeurd.
- **Geen scraper** zonder expliciete bevestiging dat we toestemming hebben. **Collectosk: toestemming bevestigd door BabaYan op 2026-12-01.** Scrape beleefd (≥ 2 s per request, caching, alleen wat nodig is) en stop bij blokkades of gewijzigde voorwaarden. `collectosk.com` moet in de netwerkinstellingen van de omgeving toegestaan zijn; werk daar niet omheen. Andere bronnen: eerst vragen.
- **Nooit een prijs verzinnen.** Geen comps betekent `no_data` en een mens beoordeelt. Een indicatieve waarde (afgeleid van andere parallels) wordt altijd zichtbaar gelabeld en nooit automatisch aangeboden.
- **Extractie gokt niet.** Wat niet zichtbaar is, wordt `null` of krijgt een lage confidence.
- **Secrets alleen in `.env`.** Nooit in code, logs, fixtures of commits. Nieuwe variabelen komen ook in `.env.example`.
- **Niets faalt stil.** Externe fouten geven status `waiting_external` of `error` met een reden.

## Conventies
- TypeScript strict, ESM, pnpm. Nuxt 4 (`app/` frontend, `server/` API). Postgres met Drizzle. pg-boss voor jobs. Vitest voor tests.
- `core/` is framework-vrij: geen imports uit Nuxt, `db/` of `adapters/`. Afhankelijkheden gaan via interfaces in `core/ports/`.
- Elke externe dienst heeft een adapter in `adapters/<soort>/` met een mock- of replay-variant. Welke actief is, kies je via env (bijvoorbeeld `PRICE_PROVIDERS=mock`).
- Externe calls lopen via `core/infra` (cache, rate limit, kostenregistratie in `api_costs`).
- Bedragen in **euro-centen als integer** (`*_cents`) in DB en logica. Pas in de UI formatteren.
- Alle drempels, percentages en termijnen komen uit de config (`core/config`, versioned in `config_versions`). Nooit hardcoden.
- Een nieuwe categorie komt in `core/categories/<naam>/` en wordt geregistreerd in `registry.ts`. De plugin levert ook `formatCanonicalName`.
- Checklistdata: zie `data/checklists/README.md`. Collectosk-imports (`pnpm checklist:import`) nooit met de hand bewerken; correcties en weergavenamen in `data/checklists/overrides/`. Alleen bekende feiten, verzin geen kaarten of parallels. De matcher (`core/checklist/match.ts`) kiest uitsluitend uit de checklist; bij twijfel: vlag + fotoverzoek.
- Extractie-prompts zijn versioned (`PROMPT_VERSION`). Na een wijziging: eval draaien en de resultaten vergelijken.
- Claude API: officiële SDK `@anthropic-ai/sdk`, model uit env (`VISION_MODEL`, standaard `claude-opus-5-5`), structured outputs via `output_config.format`, adaptive thinking (staat standaard aan), effort instelbaar, server-side fallback bij een refusal. Controleer bij twijfel de actuele docs.
- Teksten voor gebruikers: Nederlands als hoofdtaal, Engels als tweede taal. Elk bod bevat "onder voorbehoud van controle bij ontvangst".
- Code, identifiers en commitberichten in het Engels. Documentatie en templates mogen Nederlands zijn.

## Commando's (aanvullen zodra ze bestaan)
- `pnpm dev`: dashboard
- `pnpm worker`: pipeline-worker
- `pnpm test`: Vitest
- `pnpm eval [--live]`: eval op `fixtures/cards/` (zonder `--live` met replay, gratis)
- `pnpm db:migrate`: migraties
- `pnpm checklist:import [--url … | --sitemap]`: Collectosk-checklists importeren (beleefd, met cache)
- `pnpm value`: hele keten op de fixtures (replay + synthetische prijzen), zonder DB
- `pnpm intake <map> --submit` + `pnpm worker`: inzending via pg-boss door de pipeline
- `docker compose up -d db`: lokale Postgres

## Tests & tooling
- Prijzen in `fixtures/prices/` zijn SYNTHETISCH (verzonnen om zones te testen), nooit als marktdata presenteren.
- Pipeline-test (`tests/pipeline.test.ts`) draait de hele keten op PGlite met een in-memory queue.
- DB-tests draaien op PGlite (in-memory Postgres) met de echte migraties. Docker is niet nodig voor `pnpm test`.
- Schema gewijzigd? Draai `pnpm db:generate` en commit de nieuwe migratie in `db/migrations/`.
- `pnpm typecheck` controleert `core/`, `adapters/`, `db/`, `scripts/` en `tests/`. Nuxt-code wordt gecontroleerd via `nuxt build`/`nuxt typecheck`.
- De Claude-adapter wordt getest met een nep-`fetch` (zie `tests/anthropic-adapter.test.ts`). Tests doen nooit echte API-calls.
- Eval-resultaten (`eval-results/*.json`) worden gecommit om runs over tijd te vergelijken. Opnames staan in `fixtures/cards/<slug>/recordings/`.

## Git
- Kleine, duidelijke commits. Branch per fase (`phase-1-extraction`, …), merge na review.
- Commitbericht: onderwerpregel, **lege regel**, dan eventuele body en trailers.
