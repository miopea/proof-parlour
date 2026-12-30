// The version is written once, in the Rust package.
import { readFileSync } from 'node:fs'
export const releaseVersion = () =>
  /^version = "(\d+\.\d+\.\d+(?:-rc\.\d+)?)"$/m.exec(
    readFileSync(new URL('crates/proof/Cargo.toml', import.meta.url), 'utf8'),
  )[1]
