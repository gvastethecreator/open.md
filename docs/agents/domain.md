# Domain docs

How engineering skills consume this repo's domain docs when exploring.

## Before exploring, read these

- **`CONTEXT.md`** at the repo root.
- **`docs/adr/`** only when that directory exists and the change touches a published decision.

If a file does not exist, proceed silently. Do not flag the absence or create a file to fill it.

## Public vs local

Tickets, task lists, and in-flight architecture spikes never live under `docs/`. Local tickets: `.scratch/open-md/issues/`. Operator architecture: `.scratch/architecture/`. `docs/adr/` is the published decision log only when README, CONTRIBUTING, or this contract treats it as public.

This repo is one product. There is no `CONTEXT-MAP.md`.

## Use the glossary's vocabulary

When output names a domain concept, use the `CONTEXT.md` term. Do not drift to a synonym the glossary avoids.

If the concept is missing from the glossary: inventing language the project does not use (reconsider), or a real gap (note it for `/grill-with-docs`).

## Flag ADR conflicts

If output contradicts an existing ADR, surface it. Do not silently override it.
