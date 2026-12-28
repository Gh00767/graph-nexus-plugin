// Contrato graph-nexus/interop@1: representação neutra de conhecimento de outras ferramentas.
export const INTEROP_FORMAT = 'graph-nexus/interop@1';

export interface Relation {
  alvo: string; // texto do link, como escrito na nota
  origem: 'connect' | 'obsidian';
  tipo?: string; // relação tipada ("Tipo:: [[Alvo]]")
}

export interface Knowledge {
  tipo: 'nota';
  id: string; // caminho no cofre
  titulo: string;
  origem: { ferramenta: 'obsidian' | 'graph-connect'; versao: string; caminho: string; revisao: string };
  relacoes: Relation[];
  situacao: 'ok' | 'ausente';
}

export interface ConnectStatus {
  instalado: boolean;
  ativo: boolean;
  versao: string;
  suporte: 'suportado' | 'nao-testado' | 'ausente';
}
