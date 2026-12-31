# Contributing

Follow [Build from source](#build-from-source) in a disposable Linux checkout. Use the fictional sample and mock integrations. Run npm test, npm run typecheck, npm run build:native, node --test integrations.test.mjs destinations.test.mjs private-review.test.mjs organization.test.mjs release.test.mjs, node destinations-check.mjs and node review-batch-check.mjs. For packaging changes run npm run package:local then npm run test:native. Keep generated files, customer data, proof databases, private provider configuration and deploy credentials out of patches.

Include a reproduction, the expected outcome and tests. Document changes to the interview, data flow or export contract. Use fictional screenshots with alternative text. See SECURITY.md for private reports.

## Build from source

Use 64-bit Linux, or Ubuntu under WSL 2. Ubuntu 24.04 is the reference system. The build is tested on x86-64 and has not been tested on ARM64 or WSL 2.

### Prepare the system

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

### Build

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

### Run it

Use `target/release/proofparlour` where the README says `proofparlour`. Try `target/release/proofparlour sandbox`, then `npm run studio`. A checkout keeps its own `proof.sqlite`. Start your agent in the checkout.

### Run the automated checks

These use fictional data and simulated services. Nothing is sent to a real site or issue tracker.

```sh
npm test
npm run test:connectors
node sandbox-check.mjs
```

`sandbox-check.mjs` starts its own sandbox and works through the sample in Chromium.

### Build problems

| What you see | What to do |
| --- | --- |
| `Exec format error` | The program was built for another processor. Compare `uname -m` with `node -p process.arch`, then rebuild from source. |
| `Cannot find module` naming a `linux-arm64` or `linux-x64` package | The packages came from another machine or processor. Delete `node_modules` and `web/node_modules`, then repeat the build. |
| `linker 'cc' not found` | Install `build-essential`. |
| `Unsupported engine`, or Node.js rejects a `.ts` file | Install Node.js 24.12 or newer in this Linux environment. |
| Chromium is missing, or a shared library cannot be loaded | Repeat `npx playwright install --with-deps chromium --no-shell`, then run `doctor`. |
| The build is killed or runs out of memory | Run `CARGO_BUILD_JOBS=2 npm run build:native`. Under WSL, also raise the memory limit in `.wslconfig`. |

## Make a release package

Each package holds the compiled program, its own Node.js and the locked dependencies. The browser is downloaded during installation and compared with checksums in the package. Commit first, because the package records the commit.

```sh
PROOF_RELEASE_KEY=PUBLIC_KEY node package-release.mjs x64 target/release/proofparlour dist/release
PROOF_SIGNING_KEY_FILE=PRIVATE_KEY_FILE node sign-release.mjs dist/release
PROOF_RELEASE_KEY=PUBLIC_KEY node check-release.mjs dist/release "$(git rev-parse HEAD)"
```

Build the ARM64 package the same way from an ARM64 program, using `arm64`. `sign-release.mjs` needs both packages from the same commit. It writes the signed manifest, `install.sh` and `SHA256SUMS`, and refuses to change a folder that is already signed or holds any other file. `check-release.mjs` checks the signature and every file again. Keep the private key outside the checkout. To try the result, run `sh dist/release/install.sh --from dist/release` in a clean Ubuntu system.

The **Release** workflow does this on native x86-64 and ARM64 machines. It stays off until the owner enables it, signs only from `main`, and only prepares a draft. The owner approves a release once, by publishing that draft. A version such as `0.4.0-rc.5` becomes a prerelease, which `proofparlour update` ignores.

Before a release, set the version in `crates/proof/Cargo.toml` and in the install command of the README. A test checks that they match.
