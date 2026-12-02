# Advent of AI Slop: all my days in one repository

Unlike the template (one repository per day), this repository holds every day, each in its own folder named
`<NN>-<title>`, for example `01-living-fishtank`. Each folder is a copy of
[the template](https://github.com/QuesmaOrg/advent-of-slop-template) without its `.github/` folder: read the
`AGENTS.md` inside the day's folder for how to build that day, and run `pnpm` commands from inside it.

- Day `NN-title` is published at `https://cjb230.github.io/advent-of-slop/NN-title/`.
- `index.html` at the root lists the days: add a line for each new day.
- `.github/workflows/pages.yml` at the root builds every `[0-9][0-9]-*` folder after each push to `main`.
- The day's `og:url` and `og:image` get `VITE_SITE_URL` set to the day's own address by the workflow.

To add a day: copy the template's files (not `.github/`, `.nvmrc` or `.gitignore`) into a new `NN-title/` folder,
set its `<advent-badge day="N" name="...">`, and add it to the root `index.html`.
