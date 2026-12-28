// Porta de armazenamento: implementada pelo Obsidian (plugin) e pelo sistema de arquivos (MCP).
export interface Port {
  /** Caminhos .md dentro do escopo acompanhado. */
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
  /** Carimbo barato (mtime+tamanho) para cache de leitura; a escrita sempre confere o conteúdo. */
  stamp?(path: string): Promise<string>;
  /** Lê, transforma e grava atomicamente; se `fn` lançar, nada é gravado. */
  process(path: string, fn: (content: string) => string): Promise<void>;
  /** Falha se o arquivo já existir. Cria as pastas necessárias. */
  create(path: string, content: string): Promise<void>;
}
