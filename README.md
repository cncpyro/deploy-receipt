# Deploy Receipt

A Gno.land maintainer can link a release to a Git commit and a digest of deployed source. A designated reviewer compares the commit with source served by Onyx and signs their observation. The realm shows the expected and observed digests and preserves the result as a shareable receipt.

## Check the deployment

Open the [browser verifier](https://cncpyro.github.io/deploy-receipt/). **Published snapshot** compares the exact Git commit with two files served by Onyx. **Before deployment** shows where the earlier manifest differs. Both examples read the current reviewer status from Onyx and link to the on-chain receipt. To compare another release, select Onyx or Gno.land mainnet and enter the public GitHub commit and package path.

To reproduce the comparison from a terminal, clone this repository and run the command below from its root with Node.js 22 or later. The RPC calls are read-only.

```sh
node --use-system-ca tools/source-check.mjs compare gno.land/r/g1mmrkm3vyuc7j8s7nnd70t0pntdqd3dlpzqc3qq/deploy_receipt ./realm
```

A match returns exit code 0. A difference returns 1 and lists changed or missing files. An RPC or input error returns 2. The command checks that the endpoint is synchronized and serves the selected chain. For a mainnet package add `--network mainnet` after the directory.

## Record a release

1. Put the exact Gno source and module manifest in a Git commit. Use `node tools/source-check.mjs digest ./realm` to calculate the expected digest.
2. From the wallet that controls the package's address-based namespace, call `Publish(release, pkgPath, "owner/repository", fullGitCommit, expectedDigest, reviewerAddress)` on the realm. The function returns the numerical receipt ID.
3. The designated reviewer checks out the commit and runs `compare` against the deployed package. Use `onChainDigest` from the result to call `Review(id, onChainDigest)` with the reviewer wallet.
4. Open `:receipt/<id>` on the realm. Each release label is unique per publisher, and each reviewer observation is recorded once.

The comparison covers deployable `.gno` files and the module manifest in the package directory. Test fixtures and project documentation are outside the digest. Each file is hashed byte-for-byte. The final SHA-256 commits to the sorted file names and file hashes, so file additions, deletions, and edits change it. Git checkout uses LF for Gno and TOML files.

Onyx adds an `[addpkg]` section to the deployed manifest. This repository preserves the canonical manifest returned by Onyx so the verifier can compare every byte. Commit `733db20` contains the exact pre-deployment manifest and demonstrates a real, file-level mismatch.

An on-chain review records the digest reported by the designated wallet. Re-run the comparison against the public RPC to independently check that observation.

## Live evidence

- [Canonical release, receipt 1](https://onyx.testnets.gno.land/r/g1mmrkm3vyuc7j8s7nnd70t0pntdqd3dlpzqc3qq/deploy_receipt:receipt/1). Commit d7894d7378ad288c420d81b3a32e1ff28f1cd48a matches the deployed package.
- [Pre-deployment manifest, receipt 2](https://onyx.testnets.gno.land/r/g1mmrkm3vyuc7j8s7nnd70t0pntdqd3dlpzqc3qq/deploy_receipt:receipt/2). Commit 733db20230ab8e7269f53ad0ce51fa3d1eb3ebcb differs in gnomod.toml.

Both receipts were published on Onyx. The designated reviewer signatures are pending. The Gno tests exercise the match and mismatch transitions with separate publisher and reviewer identities.

## Run the tests

```sh
node --test test/source-check.test.mjs
cd realm
gno test -root-dir /path/to/gnolang-gno .
gno lint -root-dir /path/to/gnolang-gno .
```

The realm was developed with Gno v1.8.1. See the [Gno install guide](https://docs.gno.land/builders/install/) for its toolchain and the [Onyx network configuration](https://docs.gno.land/resources/gnoland-networks/) for the live testnet.
