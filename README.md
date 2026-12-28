# Graph Nexus

**Experimental alpha.** An Obsidian plugin to track projects, activities and priorities as plain Markdown notes, and to hand a local AI assistant a compact context. No account, no API key, no network requests.

The interface is available in **English and Portuguese** (Settings → Graph Nexus → Language; *Auto* follows Obsidian and the system). Messages returned to AI agents and some history entries stay in Portuguese. [Versão em português](README.pt-BR.md)

![Graph Nexus panel](docs/panel-en.png)

## Install

1. Download `graph-nexus-0.5.0.zip` from [Releases](https://github.com/Gh00767/graph-nexus-plugin/releases).
2. Extract `manifest.json`, `main.js` and `styles.css` into `<vault>/.obsidian/plugins/graph-nexus/`.
3. In Obsidian: Settings → Community plugins → enable **Graph Nexus**.
4. Open it from the ribbon icon or the command **Graph Nexus: Open panel** (Portuguese: *Abrir painel*).

Try it on a test vault first: it writes its own notes into the vault. Requires Obsidian 1.8.0 or newer. Tested on Windows only.

## Build

```
npm ci
npm run build
npm test
```

## Problems

Open an issue with your Obsidian version, operating system and steps to reproduce. Do not attach private notes.

## Credits and license

Developed and maintained by Gh00767 with AI assistance (Claude by Anthropic, and ChatGPT/Codex by OpenAI). [GPL-3.0](LICENSE).
