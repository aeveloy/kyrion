# Contributing

Thanks for helping with Kyrion.

## Report a problem

Open an [issue](https://github.com/aeveloy/kyrion/issues) with your Windows version, the Kyrion version, the server type and Minecraft version, and what you expected to happen. If a server failed to start, paste the last lines of the console.

## Send a change

1. Fork the repository and create a branch.
2. Set up the project as described in the [README](README.md#build-from-source).
3. Make your change. Keep it focused, and add a test when you add logic.
4. Run both test suites and the type check:

```powershell
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri\Cargo.toml
```

5. Open a pull request that says what changed and why.

## Style

- Rust code goes in `src-tauri/src/`, one module per area. Commands return `Result<_, String>` with a message a player can act on.
- React components go in `src/components/`. Effects use a block body (`useEffect(() => { ... })`), and a test enforces it.
- Text shown to users is short and plain. Say what happened and what to do next.
- Files in a server folder are the user's. Never delete or overwrite them without a backup or a confirmation.

By contributing you agree that your work is released under the [MIT license](LICENSE).
