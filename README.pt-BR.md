# Graph Nexus

**Alpha experimental.** Plugin do Obsidian para acompanhar projetos, atividades e prioridades em notas Markdown, e entregar a uma IA local um contexto compacto. Sem conta, sem chave de API e sem acesso à rede.

A interface está em **português e inglês** (Configurações → Graph Nexus → Idioma; *Auto* segue o Obsidian e o sistema).

![Painel do Graph Nexus](docs/panel-pt.png)

## Instalar

1. Baixe `graph-nexus-0.5.0.zip` em [Releases](https://github.com/Gh00767/graph-nexus-plugin/releases).
2. Extraia `manifest.json`, `main.js` e `styles.css` para `<cofre>/.obsidian/plugins/graph-nexus/`.
3. No Obsidian: Configurações → Plugins da comunidade → ative **Graph Nexus**.
4. Abra pelo ícone na barra lateral ou pelo comando **Graph Nexus: Abrir painel**.

Experimente primeiro em um cofre de teste: o plugin grava notas próprias no cofre. Requer Obsidian 1.8.0 ou mais novo. Testado apenas no Windows.

## Compilar

```
npm ci
npm run build
npm test
```

## Problemas

Abra uma issue com a versão do Obsidian, o sistema e os passos para reproduzir. Não anexe notas particulares.

## Créditos e licença

Desenvolvido e mantido por Gh00767 com assistência de inteligência artificial (Claude, da Anthropic, e ChatGPT/Codex, da OpenAI). [GPL-3.0](LICENSE).
