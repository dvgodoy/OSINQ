# OSINQ Network

The Open Scientific Inquiry Network is a proposal for scientific publishing that is free to read and publish, with independent verification and public credit for the people who make research more reliable.

[Website](https://osinq.org/) · [Whitepaper PDF](docs/whitepaper/OSINQ-Whitepaper.pdf) · [LaTeX source](docs/whitepaper/OSINQ-Whitepaper.tex) · [Contributing](CONTRIBUTING.md)

## Contribute

- [Suggest a change](https://github.com/dvgodoy/OSINQ/issues/new?template=whitepaper-suggestion.md) in plain language. Link to the section and explain what you would change.
- [Propose a LaTeX edit](https://github.com/dvgodoy/OSINQ/edit/main/docs/whitepaper/OSINQ-Whitepaper.tex) in the browser or open a pull request from a fork.
- [Browse issues](https://github.com/dvgodoy/OSINQ/issues), [pull requests](https://github.com/dvgodoy/OSINQ/pulls), and [published editions](https://github.com/dvgodoy/OSINQ/releases).

## Repository layout

| Path | Contents |
| --- | --- |
| [docs/](docs/) | Static website published through GitHub Pages |
| [docs/whitepaper/OSINQ-Whitepaper.tex](docs/whitepaper/OSINQ-Whitepaper.tex) | Editable whitepaper source |
| [docs/whitepaper/OSINQ-Whitepaper.pdf](docs/whitepaper/OSINQ-Whitepaper.pdf) | PDF served by the website |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution, editorial review, and credit policies |
| [.github/workflows/whitepaper.yml](.github/workflows/whitepaper.yml) | Whitepaper build and PDF preview workflow |
| [worker/](worker/) | Cloudflare Worker, D1 schema, and tests for the supporter directory and contact form |

## Build the whitepaper

Run this from the repository root with LaTeX and Latexmk installed. On Ubuntu, the workflow installs `latexmk`, `texlive-latex-extra`, `texlive-pictures`, and `lmodern`.

```sh
latexmk -norc -pdf -pdflatex='pdflatex -no-shell-escape %O %S' \
  -interaction=nonstopmode -halt-on-error -file-line-error \
  -outdir=build docs/whitepaper/OSINQ-Whitepaper.tex
```

The preview is written to `build/OSINQ-Whitepaper.pdf`. The [Build whitepaper workflow](https://github.com/dvgodoy/OSINQ/actions/workflows/whitepaper.yml) runs on pull requests, pushes to `main`, and manual dispatch. Open a successful run and download `whitepaper-preview` from **Artifacts** to review the generated PDF. The workflow keeps the published copy under `docs/whitepaper/` separate from review previews.

## Publish the whitepaper

For a new whitepaper edition, update the version and date in the LaTeX source and build the PDF from that source. Review the build, commit the corresponding PDF to `docs/whitepaper/`, and tag that commit. Publish the matching PDF and LaTeX source as assets on the [GitHub release](https://github.com/dvgodoy/OSINQ/releases/new), with release notes that summarize the changes and credit contributors.

## Deploy supporter signups and contact

[Show support](https://support.osinq.org/) and [Contact](https://support.osinq.org/contact)
are served separately from GitHub Pages. Follow the [Worker setup guide](worker/README.md) to
provision D1, configure ORCID and Turnstile, and route messages to your verified inbox.
The [privacy policy](docs/privacy.html) and [data policy](docs/data-policy.html) describe the public register.

## License

The site’s original content and the whitepaper are available under **CC BY 4.0**. Site and Worker code use **MIT**, and the bundled fonts have their own **SIL Open Font Licenses**. [Licensing and attribution](docs/CONTENT-LICENSE.md) · [MIT License](LICENSE)
