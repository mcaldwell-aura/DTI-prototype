# DTI prototype – Copilot instructions

## What this is
DTI (Driver Test Intelligence) is a tablet app prototype for AZ MVD road-test examiners to capture test data. This repo is a clickable HTML prototype for stakeholder review, hosted on GitHub Pages from `src/`.

## Where to work
- Edit only files in `src/`. Never modify `pages/`, `original/`, the root `index.html`, or `extract-pages.js`.
- Shared styles live in `src/styles.css`. Reuse existing color, spacing, and type variables; don't hard-code new values when a variable exists.
- Shared interaction logic lives in `src/runtime.js`. Shared components: `Queue.dc.html`, `RouteMap.dc.html`.
- Keep relative links, filenames, custom runtime attributes, and scale-to-fit behavior intact.
- If you add a new screen, link it from `src/index.html`.

## Design rules
- Primary device: tablet, used in a vehicle, often one-handed. Touch targets at least 44×44px.
- Match existing patterns on other screens before inventing new ones.
- Use realistic but clearly fake data. No real names, license numbers, or addresses.
- Copy should be plain, short, and action-first.

## How to work
- Make the smallest change that meets the acceptance criteria. Don't refactor unrelated code.
- If a requirement is ambiguous or conflicts with an existing screen, ask instead of guessing.
- After changes, report how each acceptance criterion was met (file + what changed), and anything you couldn't do.
