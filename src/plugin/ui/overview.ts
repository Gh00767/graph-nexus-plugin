import { localDay, suggest } from '../../core/rules.ts';
import { agentViews } from '../../core/agents.ts';
import { button, clickable, muted, originLabel, when } from './components.ts';
import { activityCard, projectCard } from './cards.ts';
import { timeline } from './history.ts';
import { matches, type Ui, type UiState } from './types.ts';

const TITLES: Record<string, string> = { precisa: 'Precisa de você', hoje: 'Para hoje', projetos: 'Projetos recentes', proximas: 'Próximas ações', recentes: 'Mudanças recentes' };

export function overview(ui: Ui, root: HTMLElement): void {
  const { index, state } = ui;
  const projects = [...index.projects.values()].filter((p) => !p.arquivado);
  const acts = [...index.activities.values()].filter((a) => !a.arquivado);
  const count = (e: string) => acts.filter((a) => a.estado === e).length;
  const connected = agentViews(index, ui.presences, new Date(), ui.plugin.config.agentes).filter((a) => a.conexao === 'conectado').length;
  const activities = (fEstado: string): Partial<UiState> => ({ section: 'atividades', fEstado, fProjeto: '', fPrioridade: '', fResponsavel: '' });

  const cur = index.projects.get(ui.plugin.config.projetoAtual);
  if (cur && !cur.arquivado) {
    const mine = acts.filter((a) => a.projeto === cur.id);
    const next = mine.find((a) => a.estado === 'em-andamento') ?? suggest(index.activities, index.projects, new Date(), cur.id)[0]?.atividade;
    const box = root.createDiv({ cls: 'gn-panel gn-current' });
    box.createDiv({ cls: 'gn-muted', text: 'Projeto atual' });
    box.createDiv({ cls: 'gn-h', text: cur.nome });
    box.createDiv({ text: `Próximo passo: ${next?.proxima_acao || next?.titulo || cur.proxima_acao || 'não informado'}` });
    box.setAttribute('role', 'button');
    clickable(box, () => ui.set({ section: 'projetos', project: cur.id }));
  }

  const kpis = root.createDiv({ cls: 'gn-kpis' });
  const kpi = (label: string, n: number, patch: Partial<UiState>) => {
    const k = kpis.createDiv({ cls: `gn-kpi ${n ? '' : 'is-zero'} ${label === 'Bloqueios' && n ? 'is-alert' : ''}` });
    k.createDiv({ cls: 'gn-kpi-n', text: String(n) });
    k.createDiv({ cls: 'gn-muted', text: label });
    k.setAttribute('role', 'button');
    clickable(k, () => ui.set(patch));
  };
  kpi('Projetos ativos', projects.filter((p) => p.estado !== 'pausado' && p.estado !== 'concluido').length, { section: 'projetos', project: '' });
  kpi('Em andamento', count('em-andamento'), activities('em-andamento'));
  kpi('Pendentes', count('pendente'), activities('pendente'));
  kpi('Bloqueios', count('bloqueado') + projects.filter((p) => p.estado === 'bloqueado').length, activities('bloqueado'));
  kpi('Concluídas', count('concluido'), activities('concluido'));
  kpi('Agentes conectados', connected, { section: 'agentes' });
  kpi('Checkpoints', index.checkpoints.length, { section: 'historico', hProjeto: '', hOrigem: '' });

  // Trabalho atual primeiro: o que está em execução ou esperando confirmação.
  const current = acts.filter((a) => (a.estado === 'em-andamento' || a.estado === 'aguardando-confirmacao') && matches(ui.search, a.titulo));
  const focus = root.createDiv({ cls: 'gn-panel gn-focus' });
  focus.createDiv({ cls: 'gn-h', text: 'Trabalho atual' });
  if (!current.length) muted(focus, 'Nada em andamento. Escolha uma das próximas ações abaixo.');
  else {
    const row = focus.createDiv({ cls: 'gn-grid' });
    for (const a of current.slice(0, 4)) activityCard(ui, row, a);
  }

  const order = [...new Set([...state.blocks.filter((b) => b in TITLES), ...Object.keys(TITLES)])];
  const grid = root.createDiv({ cls: 'gn-grid gn-overview' });
  order.forEach((id, i) => {
    const box = grid.createDiv({ cls: `gn-panel gn-block-${id}` });
    const head = box.createDiv({ cls: 'gn-panel-head' });
    const closed = state.collapsed.includes(id);
    button(head, closed ? 'chevron-right' : 'chevron-down', closed ? 'Expandir' : 'Recolher', () => ui.set({ collapsed: closed ? state.collapsed.filter((c) => c !== id) : [...state.collapsed, id] }), { iconOnly: true });
    head.createSpan({ cls: 'gn-section-title', text: TITLES[id]! });
    const move = (d: number) => {
      const next = [...order];
      next.splice(i, 1);
      next.splice(i + d, 0, id);
      ui.set({ blocks: next });
    };
    const tools = head.createSpan({ cls: 'gn-card-actions gn-right' });
    if (i > 0) button(tools, 'arrow-up', 'Mover antes', () => move(-1), { iconOnly: true });
    if (i < order.length - 1) button(tools, 'arrow-down', 'Mover depois', () => move(1), { iconOnly: true });
    if (!closed) BLOCKS[id]!(ui, box.createDiv({ cls: 'gn-section' }));
  });
}

const BLOCKS: Record<string, (ui: Ui, box: HTMLElement) => void> = {
  precisa(ui, box) {
    const { index } = ui;
    const user = ui.plugin.config.userName;
    const proposals = index.proposals.filter((p) => p.situacao === 'pendente');
    const waiting = [...index.activities.values()].filter((a) => !a.arquivado && (a.estado === 'bloqueado') && matches(ui.search, a.titulo));
    if (!proposals.length && !waiting.length) muted(box, 'Nada esperando por você.');
    for (const p of proposals.slice(0, 5)) {
      const c = box.createDiv({ cls: 'gn-card' });
      c.createDiv({ cls: 'gn-card-title', text: `Proposta de ${originLabel(p.por, user)} aguardando decisão` });
      muted(c, p.motivo || Object.keys(p.mudanca).join(', '));
      clickable(c, () => ui.set({ section: 'agentes' }));
    }
    for (const a of waiting.slice(0, 6)) activityCard(ui, box, a);
  },
  hoje(ui, box) {
    const today = localDay(new Date());
    const list = [...ui.index.activities.values()].filter((a) => !a.arquivado && a.estado !== 'concluido' && a.para_dia && a.para_dia <= today && matches(ui.search, a.titulo));
    if (!list.length) muted(box, 'Nada planejado para hoje.');
    for (const a of list.slice(0, 8)) activityCard(ui, box, a, a.para_dia < today ? [`Planejada para ${a.para_dia}`] : []);
  },
  projetos(ui, box) {
    const list = [...ui.index.projects.values()]
      .filter((p) => !p.arquivado && matches(ui.search, p.nome, p.descricao, p.proxima_acao))
      .sort((a, b) => b.atualizado.localeCompare(a.atualizado));
    if (!list.length) muted(box, 'Nenhum projeto encontrado.');
    for (const p of list.slice(0, 6)) projectCard(ui, box, p, true);
    if (list.length > 6) button(box, 'folder', `Ver todos (${list.length})`, () => ui.set({ section: 'projetos', project: '' }));
  },
  proximas(ui, box) {
    const list = suggest(ui.index.activities, ui.index.projects, new Date()).filter((x) => matches(ui.search, x.atividade.titulo)).slice(0, 5);
    if (!list.length) muted(box, 'Sem atividades liberadas para sugerir.');
    for (const x of list) activityCard(ui, box, x.atividade, [`Por quê: ${x.motivos.join(', ')}`]);
  },
  recentes(ui, box) {
    const list = timeline(ui, '', '').slice(0, 8);
    if (!list.length) muted(box, 'Nada registrado ainda.');
    for (const e of list) {
      const row = box.createDiv({ cls: 'gn-row' });
      row.createSpan({ cls: 'gn-muted', text: when(e.em).slice(5) });
      row.createSpan({ text: e.titulo });
      row.createSpan({ cls: 'gn-muted', text: e.origem });
      clickable(row, e.open);
    }
  },
};
