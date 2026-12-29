# Master Design brand assets

The horizontal signature pairs the matte gold Master M with neutral design lettering. Keep the descender of the g visible, with the M at the same scale and baseline as in the other products. Choose `on-light` or `on-dark` for the background. Use the small drawing at 16–24px. Stacked and standalone wordmarks retain the full product name. Black and white variants are monochrome.

The README switches between `master-design-github-light.png` and `master-design-github-dark.png` at 1280 × 640. The unsuffixed banner and its SVG use the dark surface. The site uses the 1200 × 630 card in `site/public/brand/`. Older dimensional filenames contain identical flat artwork.

These files are exports from [Master](https://master.co/brand). Regenerate them there with `bun run brand:assets`, then run `.venv/bin/python brand/source/products.py design ../master-design`. Use `--check` to compare without writing.
