# The Proof Parlour

*Every detail deserves a second look.*

The Proof Parlour helps you check a website through a visitor’s eyes. Can a reader find the trail guide on a phone? Did the new edition drop a paragraph? Does the same typo appear on four pages?

Plan a proof with your coding agent, watch it in Studio and compare the evidence before deciding what to fix. You can check one site or compare two builds. The built-in sample runs locally without an agent or an account.

[Install](#install) · [Try the sample](#try-the-sample) · [Proof your own site](#proof-your-own-site) · [Set up your agent](#set-up-your-agent) · [Help](#help) · [Full guide](GUIDE.md)

![Studio shows a completed sample proof with nine findings and a View findings button](docs/screenshots/studio.png)

## Install

> **0.4.0-rc.6 is a test version.** Please try it and [tell us how the installation went](https://github.com/miopea/proof-parlour/issues/new?template=installation.yml). If it is not on the [releases page](https://github.com/miopea/proof-parlour/releases) yet, the command below has nothing to download. [Build from source](CONTRIBUTING.md#build-from-source) instead.

On Ubuntu 24.04, or Ubuntu 24.04 under WSL 2, run this in a terminal:

```sh
curl -fLO https://github.com/miopea/proof-parlour/releases/download/v0.4.0-rc.6/install.sh && sh install.sh
```

Then start Studio:

```sh
proofparlour studio
```

The installer picks the right package for your processor, checks its signature and checksum, and tests the browser before it finishes. You do not need Node.js, Rust or a compiler. Allow about 2 GB of free space.

It installs for your user only, under `~/.local`. It asks before the one step that needs administrator access, which adds the system libraries Chromium uses. It also adds the command to your `PATH`, so open a new terminal afterwards. Use `sh install.sh --no-path` to skip that.

### Platform status

| Platform | Status |
| --- | --- |
| Ubuntu 24.04 on x86-64 | Tested |
| Ubuntu 24.04 on ARM64 | Tested on GitHub's ARM64 servers, **not yet on a personal ARM64 computer** |
| Ubuntu 24.04 under WSL 2 | **Not yet tested** |
| Windows | Use Ubuntu under WSL 2. A native installer is [planned](PRODUCT.md#platforms) |
| macOS | Not supported yet. An Apple Silicon installer is [planned](PRODUCT.md#platforms) |

<details>
<summary>Check the download yourself</summary>

From one release, download these files into an empty folder: `install.sh`, `release-manifest.json`, `release-manifest.json.sig`, `SHA256SUMS` and the package for your processor. Run `uname -m` to see which one you need. `aarch64` means `arm64`, and `x86_64` means `x64`.

```sh
sha256sum -c --ignore-missing SHA256SUMS
sh install.sh --from .
```

`install.sh` carries the key that later files are checked with, so download it only from this repository's releases page. The signature cannot protect you if that page itself is replaced.

Every file you downloaded must say `OK`. The installer then checks the signature on the manifest and compares the package with it. It stops before running anything from the package if either one differs. The browser still comes from Playwright's download site and is checked against a checksum inside the package.

</details>

## Try the sample

The sample uses fictional data, a temporary workspace and a free port of its own.

```sh
proofparlour sandbox
```

1. Open the local address printed by `sandbox`. Under WSL, open it in your Windows browser. Choose **Run sample** on the Dashboard.
2. When the proof finishes, choose **View findings**. The sample compares two versions of a fictional site. It checks 12 page views and four API responses, then presents **nine findings** for review. A different number means something went wrong.
3. Open **Repeated footer** and choose **Review finding**. Compare the expected link with “Return to the the library”. Expand **Where it appeared** to see all four occurrences.
4. Add a note for the person fixing the footer. Choose **Confirm**, **Dismiss** or **Needs evidence**.

![Review of a repeated word showing the expected and observed footer, a reviewer note and three decisions](docs/screenshots/review-footer.png)

<details>
<summary>See which pages and screens the sample checked</summary>

Open **Coverage &amp; checks** to inspect the page inventory. Compare the desktop and phone views for each build. Then look for **Lost paragraphs** in the findings. Can you spot where “Carry a printed map.” disappeared?

![Sample coverage with page views, API checks and a page inventory split by build and screen size](docs/screenshots/coverage.png)

</details>

Press **Ctrl+C** to stop the sandbox. It deletes its temporary data on shutdown. Use regular Studio for work you want to keep.

## Proof your own site

**Proof only sites you trust.** The browser that opens them runs without Chromium's own sandbox, so a hostile page that breaks out of the browser could reach the files of your account.

Start Studio and leave it running.

```sh
proofparlour studio
```

Open [Studio on your computer](http://127.0.0.1:4377). Then ask your coding agent for a proof, using a site you are allowed to test.

> Proof https://staging.example.org for a first-time reader. Can they find the latest issue and read an article on a phone? Keep the findings local.

- **Plan.** Choose a fresh proof, a retest of known issues or a search for missed opportunities. Agree on pages, accounts, allowed actions, devices and limits before approving the plan.
- **Follow.** Open **Proofs** to watch progress. Check which journeys have evidence and which were blocked or only partly reviewed.
- **Decide.** Open **Review** to compare findings, add instructions and decide what to keep. Preparing a draft leaves it local. Check the destination and preview before sending anything.
- **Verify.** After a fix ships, use **Follow-up** to retest the affected journey on the deployed build.

Stop Studio with **Ctrl+C**. Your proof history will be there when you return.

## Set up your agent

You need a coding agent that can use a terminal, such as Claude Code or Codex.

1. Run `proofparlour status`. It prints the location of your workspace.
2. Start your agent in that folder. The interview skill is already there.
3. Type `/proof-interview` in Claude Code or `$proof-interview` in Codex. Ask any other agent to follow `.agents/skills/proof-interview/SKILL.md`.

The agent asks about the site, the pages and the limits, then waits for your approval. You can proof a site without opening its source code. Your agent may send what it reads to its provider, so use test accounts and synthetic records. See [Privacy](PRIVACY.md).

## What you can check

Choose the depth of each discipline during the interview.

| Focus | Disciplines |
| --- | --- |
| Reader experience | Functional journeys, design and usability, accessibility |
| Publishing | Editorial quality, cross-page consistency, search visibility |
| Reliability | Performance, data integrity, security, privacy |
| Implementation | Read-only code review with separate repository permission |

## Review a batch

Open **Review** for a completed local assignment. Filter findings, select the reports you want and export them. When an operator has connected a destination, check the outgoing reports and confirm the selected batch. The sample above has a separate review summary.

![Two synthetic findings selected for export or GitHub review](docs/screenshots/export.png)

## Where the data goes

| Workflow | Requirements | Output |
| --- | --- | --- |
| Sample | Local install | Disposable synthetic evidence |
| Website proof | Authorized site, browser and terminal agent | Local evidence and findings |
| Export | Finished local assignment | Markdown or JSON on your computer |
| Issue Reporting, optional | GitHub Issues, an HTTPS receiver or your own adapter | Selected reports after confirmation |
| Task Management, optional | Swarm, or Jira by manual handoff | Selected tasks after confirmation |

Local Studio listens only on your computer and has no login. Keep it private. Both kinds of connection are off until you set them up. Each project has its own switches in Settings. See [Reporting destinations](INTEGRATIONS.md).

## Update or remove

Stop Studio first.

| Command | What it does |
| --- | --- |
| `proofparlour update` | Installs the newest finished release after the same checks. Add `--check` to only look. It never moves you to a test version. To go from one test version to the next, run the new install command from this page |
| `proofparlour rollback` | Returns to the release you had before |
| `proofparlour doctor` | Checks that the browser works |
| `proofparlour uninstall` | Removes the program, its browser and the `PATH` line. It keeps your projects, evidence and settings |

An update backs up your project databases, and a failed update leaves the release you had. Your work stays in `~/.local/share/proofparlour/projects` until you delete it.

## Help

| What you see | What to do |
| --- | --- |
| `proofparlour: command not found` | Open a new terminal, or run `~/.local/bin/proofparlour`. |
| The signature or checksum does not match | Delete the downloaded files and download them again. If it happens twice, do not install. [Tell us](SECURITY.md). |
| Browser libraries are missing | Run the two commands the installer printed, or ask an administrator to. Then run the installer again. |
| Proof Parlour is running | Stop Studio with **Ctrl+C** and close agents that use it. Then repeat the update. |
| A copy that was built from source is installed | The installer leaves that copy alone. Use `PROOF_PREFIX=/another/full/path sh install.sh` to install beside it. |
| `Unable to bind loopback port 4377` | Stop the other Studio, or run `proofparlour studio --port 4400`. |
| Under WSL, the page does not open in Windows | Use the exact address printed in the terminal. Run `wsl --update` in PowerShell, then `wsl --shutdown`, and try again. |

For anything else, fill in the [installation report](https://github.com/miopea/proof-parlour/issues/new?template=installation.yml). It asks for the output of these commands. Reports are public, so remove your user name from any paths.

```sh
uname -m
. /etc/os-release && echo "$PRETTY_NAME"
proofparlour doctor
```

## More

[Guide](GUIDE.md) · [Reporting](INTEGRATIONS.md) · [Contribute or build from source](CONTRIBUTING.md) · [Security](SECURITY.md) · [Roadmap](PRODUCT.md#platforms) · [Team deployment](DISTRIBUTION.md)

Source is offered under [Apache-2.0](LICENSE). See [notices](NOTICE).
