# keyvium

Shares a mouse, keyboard and clipboard between a Mac and an Ubuntu (GNOME) computer over the LAN.
How to use it: README.md. How it works and why: docs/design.md.

- UI: Svelte 5 through svelte-appkit, from a checkout next to this one (`../svelte-appkit`).
- Agent code must be erasable TypeScript; `linux/ui` is GJS and imports the compiled `src/core`.
- The Mac and the agent must speak the same protocol version: update both together.
- Before a commit: `pnpm test` and `pnpm check`.
