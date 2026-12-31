# Contributing to OSINQ

You can suggest changes to the whitepaper, flag factual errors, improve explanations, and propose revisions to the protocol.

## Suggest a change

[Open a whitepaper suggestion](https://github.com/dvgodoy/OSINQ/issues/new?template=whitepaper-suggestion.md) or [join an existing issue](https://github.com/dvgodoy/OSINQ/issues). LaTeX is optional.

- Name the edition and the section, page, or sentence you’re responding to.
- Explain the problem and describe the change you propose. Include suggested wording or a concrete example when useful.
- Add source links for factual claims. For a design change, describe who it affects, what trade-off it introduces, and how the pilot could test it.
- Use public source material and omit confidential or personal information.

For proposals that change the protocol, use the issue to discuss the design before editing the document. Straightforward wording, typo, and citation fixes can go directly to a pull request.

## Propose an edit

1. [Edit the LaTeX source in GitHub](https://github.com/dvgodoy/OSINQ/edit/main/docs/whitepaper/OSINQ-Whitepaper.tex) or [fork the repository](https://github.com/dvgodoy/OSINQ/fork) and edit it locally.
2. Open a pull request to `main`. Summarize the change, link any related issue, and state how you checked it. For website-only changes, edit the relevant files in `docs/`.
3. Open the **Build whitepaper** check and download the `whitepaper-preview` artifact from the successful run. Review the changed pages, references, and layout. If GitHub asks for maintainer approval before running a first-time contributor’s workflow, the maintainers can review it in the pull request.
4. Keep generated preview PDFs out of ordinary pull requests. A maintainer updates the public PDF when preparing an edition. The [README](README.md#build-the-whitepaper) gives the local build command.

## Editorial review and credit

Maintainers review proposals for accuracy, evidence, clarity, and fit with the project. Document the reasoning for major protocol decisions in the issue or pull request so readers can follow the decision later. The source remains open to further proposals. Published editions are versioned in [Releases](https://github.com/dvgodoy/OSINQ/releases).

GitHub records contributions through issues, commits, and pull requests. Release notes can acknowledge substantive contributions and their roles. For someone who co-develops a substantial revision, discuss coauthorship for that edition before publication.

By submitting a contribution, you agree that it can be distributed under the license for the material you are editing. Whitepaper and site content use CC BY 4.0, and site code uses MIT. Identify any material with separate ownership or license terms. [Licensing and attribution](docs/CONTENT-LICENSE.md) · [MIT License](LICENSE)
