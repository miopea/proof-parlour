# The Proof Parlour

*Every detail deserves a second look.*

The Proof Parlour helps you check a website through a visitor’s eyes. Can a reader find the trail guide on a phone? Did the new edition drop a paragraph? Does the same typo appear on four pages?

Plan a proof with your coding agent, watch it in Studio and compare the evidence before deciding what to fix. You can check one site or compare two builds. The built-in sample runs locally without an agent or an account.

[Install](#install) · [Try the sample](#try-the-sample) · [Troubleshooting](#troubleshooting) · [Proof your own site](#proof-your-own-site) · [Full guide](GUIDE.md)

![Studio shows a completed sample proof with nine findings and a View findings button](docs/screenshots/studio.png)

## Install

Build from source on 64-bit Linux, or on Ubuntu under WSL 2. Ubuntu 24.04 is the reference system.

### Platform status

| Platform | Status |
| --- | --- |
| Linux x86-64 | Built and tested on Ubuntu 24.04 |
| Linux ARM64 | **Not yet tested.** The locked dependencies, Node.js, Rust and Chromium all publish ARM64 Linux builds |
| Ubuntu under WSL 2 | **Not yet tested** on x86-64 or ARM64 |
| macOS and native Windows | Not supported. On Windows use WSL 2 |

If you try an untested platform, please [report what happened](#report-an-installation-result).

### Prerequisites

Run everything in the same Linux environment. Under WSL that means the Ubuntu terminal, with the source in your Linux home folder rather than under `/mnt/c`.

1. Check the processor. `uname -m` prints `aarch64` on ARM64 and `x86_64` on x86-64.
2. Install the system tools.

   ```sh
   sudo apt update
   sudo apt install -y git curl ca-certificates build-essential openssl
   ```

3. Install Node.js 24.12 or newer from [nodejs.org](https://nodejs.org/en/download). Choose Linux and your processor, **ARM64** or x64. The Node.js package in Ubuntu 24.04 is too old.
4. Install stable Rust 1.90 or newer from [rustup.rs](https://rustup.rs). It detects the processor. Open a new terminal afterwards.
5. Confirm the versions. The second command must print `arm64` on ARM64. If it prints `x64`, you have the wrong Node.js build.

   ```sh
   node --version
   node -p process.arch
   cargo --version
   rustc -vV | grep host
   ```

Allow about 3 GB of free disk space for the build, packages and browser.

### Build from source

Clone the repository, then build.

```sh
git clone https://github.com/miopea/proof-parlour.git
cd proof-parlour
npm ci --ignore-scripts
npx playwright install --with-deps chromium --no-shell
npm run build:native
```

Playwright asks for administrator access to install browser libraries. Run everything else as your normal user, without `sudo`.

### Check the browser

```sh
target/release/proofparlour doctor
```

This opens Chromium and prints one line. Look for `"rendered":true` and `"https":true`. The sample does not need `h264Decoded`, which only says whether this browser can play a common video format. Fix any error here before you run the sample.

<details>
<summary>Already have a Linux archive from the maintainer?</summary>

An archive contains a compiled program. It runs only on the processor type it was built on, so an x86-64 archive will not start on ARM64. Place the archive and its checksum file in an empty directory. Check the download first.

```sh
sha256sum -c proofparlour.tar.gz.sha256
```

Continue only if the result is `OK`.

```sh
tar -xzf proofparlour.tar.gz
node proofparlour/install-local.mjs
export PATH="$HOME/.local/bin:$PATH"
proofparlour sandbox
```

The installer downloads Chromium and the runtime dependencies. Add the `export` line to your shell profile to keep the command available.

</details>

## Try the sample

The sample uses fictional data, a temporary workspace and a free port of its own.

```sh
target/release/proofparlour sandbox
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

### Run the automated checks

These use fictional data and simulated services. Nothing is sent to a real site or issue tracker.

```sh
npm test
npm run test:connectors
node sandbox-check.mjs
```

`sandbox-check.mjs` starts its own sandbox and works through the sample in Chromium.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `Exec format error` | The program was built for another processor. Compare `uname -m` with `node -p process.arch`, then rebuild from source. |
| `Cannot find module` naming a `linux-arm64` or `linux-x64` package | The packages came from another machine or processor. Delete `node_modules` and `web/node_modules`, then repeat the build. |
| `linker 'cc' not found` | Install `build-essential`. |
| `Unsupported engine`, or Node.js rejects a `.ts` file | Install Node.js 24.12 or newer in this Linux environment. |
| Chromium is missing, or a shared library cannot be loaded | Repeat `npx playwright install --with-deps chromium --no-shell`, then run `doctor`. |
| `Unable to bind loopback port 4377` when starting Studio | Stop the other Studio, or run `target/release/proofparlour studio --port 4400`. The sample picks a free port itself. |
| The build is killed or runs out of memory | Run `CARGO_BUILD_JOBS=2 npm run build:native`. Under WSL, also raise the memory limit in `.wslconfig`. |
| Under WSL, the page does not open in Windows | Use the exact address printed in the terminal. Run `wsl --update` in PowerShell, then `wsl --shutdown`, and try again. |

### Report an installation result

Send the maintainer the output of these commands, the step you reached and the first error. Remove your user name from any paths.

```sh
uname -m
. /etc/os-release && echo "$PRETTY_NAME"
node --version && node -p process.arch
rustc -vV | grep -E 'release|host'
git rev-parse HEAD
```

Say whether you used WSL, whether `doctor` passed and how many findings the sample showed.

## Proof your own site

Start Studio from the checkout and leave it running.

```sh
npm run studio
```

Open [Studio on your computer](http://127.0.0.1:4377). In a second terminal in the checkout, run `target/release/proofparlour status`. For an archive installation, use `proofparlour studio` and `proofparlour status` instead.

Start your coding agent in the Proof Parlour workspace shown by `status`. You can proof a site without opening its source repository. Use `/proof-interview` in Claude Code or `$proof-interview` in Codex. Try a request like this with your own staging address.

> Proof https://staging.example.org for a first-time reader. Can they find the latest issue and read an article on a phone? Keep the findings local.

- **Plan.** Choose a fresh proof, a retest of known issues or a search for missed opportunities. Agree on pages, accounts, allowed actions, devices and limits before approving the plan.
- **Follow.** Open **Proofs** to watch progress. Check which journeys have evidence and which were blocked or only partly reviewed.
- **Decide.** Open **Review** to compare findings, add instructions and decide what to keep. Preparing a draft leaves it local. Check the destination and preview before sending anything.
- **Verify.** After a fix ships, use **Follow-up** to retest the affected journey on the deployed build.

Stop Studio with **Ctrl+C**. Your proof history will be there when you return.

## Privacy and development

Local Studio listens on loopback and has no login. Keep it private. Use test accounts and synthetic records. Check what your coding agent can transmit before working with sensitive content. See [Privacy](PRIVACY.md) and [managed sessions and private output](GUIDE.md#managed-sessions-and-private-output).

The local app uses Rust, SQLite, a React interface and Playwright browser workers. Run `npm test` for the core tests. For a change, include a reproducible example with fictional data. Keep credentials, private reports and customer screenshots out of issues and patches.

[Developer setup](GUIDE.md#developer-setup-on-linux-and-wsl) · [Worker boundaries](workers/README.md) · [Team deployment](DISTRIBUTION.md) · [Product notes](PRODUCT.md)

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
| Optional delivery | Configured GitHub Issues or HTTPS receiver | Selected reports after confirmation |

Claude Code and Codex can use the included interview skills. Other terminal agents can follow the same [interview](.agents/skills/proof-interview/SKILL.md). Your agent may transmit what it reads to its provider. Browsing contacts the target site.

[Reporting setup](INTEGRATIONS.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Roadmap](PRODUCT.md#public-core-and-organization-deployments)

Source is offered under [Apache-2.0](LICENSE). See [notices](NOTICE).
