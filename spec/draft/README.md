# Working draft 2 — "AD4M, said in agent-centric semantic trees"

**Status: working draft 2, 12 Dec 2026.** Not final. The notation is not
parsed by any tool; the conformance vectors under `../vectors/` are what
the code agrees on today.

- `ad4m-in-agent-centric-trees-working-draft-2.md` — the draft, canonical
  source (concatenated from `parts/` by `build.sh`).
- `spec.md` — the same text rendered for GitHub: each HTML figure of the
  draft is replaced by `figures/figNN.png`, and the draft's `.key`,
  `.warn`, `.sub` and `.tag` HTML is plain markdown. This is the file to
  read in a browser.
- `ad4m-in-agent-centric-trees-working-draft-2.pdf` — the print build.
- `parts/` — the draft's sources (`p0, p3, p4, p6, p7, p8, p9`; the gaps
  in numbering are the draft author's own).
- `style.css`, `build.sh` — the print pipeline.
- `CHANGES.md` — what changed between working draft 1 and 2.
- `figures/figNN.png` — the rendered figures, referenced by `spec.md`.
- `render-figures.mjs` — regenerates `figures/` and `spec.md` from the
  markdown.

## Rebuild

```sh
./build.sh                  # md -> body.html -> doc.html -> PDF (+ pv-*.png pages)
node render-figures.mjs     # .fig divs -> figures/figNN.png, and spec.md
```

`build.sh` needs `marked` (via `npx`), `chromium` and `pdftoppm`.
`render-figures.mjs` needs `chromium` and `magick` (ImageMagick).

The whole API surface, as patterns only: [../API.md](../API.md).

SDNA bundles and capability discovery (proposal, 14 Dec): [sdna-bundle.md](sdna-bundle.md), PDF [sdna-bundle.pdf](sdna-bundle.pdf), built by `build-bundle.sh`.
