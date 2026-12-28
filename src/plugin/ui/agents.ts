import { PERMISSION_LABEL } from '../../core/access.ts';
import { CONNECTION_LABEL, EXECUTION_LABEL, agentViews } from '../../core/agents.ts';
import { agentKey } from '../../core/service.ts';
import { INSTRUCTION_STATUS, NexusError, type Proposal } from '../../core/schema.ts';
import { button, clickable, muted, originLabel, section, when } from './components.ts';
import { matches, type Ui } from './types.ts';

const ACCESS = { off: 'Desligado', read: 'Somente leitura', write: 'Leitura e escrita' };

// Blocos secundários abertos: sobrevivem ao redesenho.
const opened = new Set<string>();
function fold(parent: HTMLElement, key: string, title: string): HTMLDetailsElement {
  const box = parent.createEl('details', { cls: 'gn-fold' });
  box.open = opened.has(key);
  box.createEl('summary', { cls: 'gn-section-title', text: title });
  box.addEventListener('toggle', () => void (box.open ? opened.add(key) : opened.delete(key)));
  return box;
}

export function agents(ui: Ui, root: HTMLElement): void {
  const { index } = ui;
  const cfg = ui.plugin.config;
  const user = cfg.userName;
  muted(root, `Acesso dos agentes: ${ACCESS[cfg.agentAccess]}${cfg.agentesSoPropoem ? ' · mudanças de planejamento só por proposta' : ''}. Instruções são lidas quando o agente consulta; não há envio instantâneo.`);
  const grid = root.createDiv({ cls: 'gn-grid' });
  for (const a of agentViews(index, ui.presences, new Date(), cfg.agentes)) {
    const record = cfg.agentes.find((r) => r.chave === a.chave);
    const card = grid.createDiv({ cls: 'gn-card' });
    card.dataset.agent = a.chave;
    const top = card.createDiv({ cls: 'gn-card-top' });
    top.createSpan({ cls: 'gn-card-title', text: a.nome });
    top.createSpan({ cls: `gn-badge gn-conn-${a.conexao}`, text: CONNECTION_LABEL[a.conexao] });
    card.createDiv({ cls: `gn-exec gn-exec-${a.execucao}`, text: EXECUTION_LABEL[a.execucao] });
    muted(card, a.explicacao);
    const p = a.presenca;
    const act = a.atividade ?? (p?.atividade ? index.activities.get(p.atividade) : undefined);
    const last = index.checkpoints.find((c) => agentKey(c.por) === a.chave && (!act || c.atividade === act.id));
    const op = index.events.find((e) => agentKey(e.por) === a.chave);
    // Quatro níveis de certeza, do planejado ao confirmado pelo usuário.
    const own = index.checkpoints.find((c) => agentKey(c.por) === a.chave && (!act || c.atividade === act.id));
    const proven = !!own?.evidencias.length;
    const confirmed = act?.estado === 'concluido' && act.estado_por === 'usuario';
    const levels: [string, boolean][] = [
      ['Atribuída', !!a.atividade],
      ['Informada pelo agente', !!p && !p.encerrado_em && a.execucao === 'ativa'],
      ['Com evidência', proven],
      ['Confirmada por você', confirmed],
    ];
    const ladder = card.createDiv({ cls: 'gn-steps gn-levels' });
    for (const [label, on] of levels) ladder.createSpan({ cls: on ? 'is-done' : '', text: label });
    const rows = (title: string, list: [string, string][]) => {
      const filled = list.filter(([, v]) => v);
      if (!filled.length) return;
      const host = title === 'Trabalho' ? card.createDiv({ cls: 'gn-block' }) : fold(card, `${a.chave}:${title}`, title);
      if (title === 'Trabalho') host.createDiv({ cls: 'gn-section-title', text: 'Trabalho atual' });
      // Abrir o bloco não abre o inspetor.
      host.addEventListener('click', (e) => title !== 'Trabalho' && e.stopPropagation());
      const dl = host.createDiv({ cls: 'gn-fields' });
      for (const [k, v] of filled) {
        dl.createDiv({ cls: 'gn-muted', text: k });
        dl.createDiv({ text: v });
      }
    };
    rows('Trabalho', [
      ['Projeto', index.projects.get(act?.projeto ?? p?.projeto ?? '')?.nome ?? ''],
      ['Atividade', act?.titulo ?? ''],
      ['Objetivo da sessão', p?.objetivo ?? ''],
      ['Próxima ação', act?.proxima_acao || last?.proxima_acao || ''],
      ['Bloqueio', act?.motivo_bloqueio ?? ''],
    ]);
    rows('Evidência', [
      ['Última evidência', act?.operacao_evidencia || last?.evidencias.join('; ') || ''],
      ['Último resultado', last?.executado.join('; ') ?? ''],
      ['Última operação', op ? `${op.tipo} ${op.detalhe} (${when(op.em)})` : (p?.ultima_ferramenta ?? '')],
    ]);
    rows('Conexão', [
      ['Último contato', p ? `${when(p.ultimo_contato)} UTC${p.encerrado_em ? ' (sessão encerrada)' : ''}` : 'nunca'],
      ['Permissões', record ? (record.ativo ? record.permissoes.map((x) => PERMISSION_LABEL[x]).join(', ') : 'Credencial revogada') : ACCESS[cfg.agentAccess]],
    ]);
    if (p) muted(card, p.verificado ? 'Credencial verificada pelo servidor.' : `Nome declarado pelo cliente: "${p.nome}" (não verificado).`);
    const paused = index.instructions.find((i) => i.tipo === 'pausa' && i.situacao === 'aplicada' && i.atividade === act?.id);
    if (paused && act?.estado === 'em-andamento') card.createDiv({ cls: 'gn-reason', text: 'Pausa marcada como aplicada, mas a atividade continua em andamento.' });
    if (act) clickable(card, () => ui.inspect(act.id));
  }

  const open = index.instructions.filter((i) => i.situacao !== 'aplicada' && i.situacao !== 'recusada' && matches(ui.search, i.texto, i.para));
  const s = section(root, 'Instruções e solicitações', open.length);
  if (index.projects.size) button(s, 'send', 'Nova instrução', () => ui.plugin.newInstruction(ui.state.project || [...index.projects.keys()][0]!));
  if (!open.length) muted(s, 'Nenhuma instrução pendente.');
  const old = index.instructions.filter((x) => !open.includes(x)).slice(0, 5);
  const history = old.length ? fold(s, 'historico', `Histórico recente (${old.length})`) : s;
  for (const i of [...open, ...old]) {
    const c = (open.includes(i) ? s : history).createDiv({ cls: 'gn-card' });
    c.dataset.id = i.id;
    c.createDiv({ cls: 'gn-card-title', text: `${{ instrucao: '', pausa: 'Pedido de pausa: ', checkpoint: 'Pedido de checkpoint: ' }[i.tipo]}${i.texto}` });
    const steps = c.createDiv({ cls: 'gn-steps' });
    const at = INSTRUCTION_STATUS.indexOf(i.situacao);
    for (const [n, st] of INSTRUCTION_STATUS.entries()) {
      if (st === 'recusada' && i.situacao !== 'recusada') continue;
      if (st === 'aplicada' && i.situacao === 'recusada') continue;
      steps.createSpan({ cls: n <= at ? 'is-done' : '', text: st });
    }
    muted(c, `Para ${i.para || 'qualquer agente'} · ${index.activities.get(i.atividade)?.titulo ?? index.projects.get(i.projeto)?.nome ?? ''} · ${when(i.criado_em)} UTC`);
    if (i.resposta) c.createDiv({ text: `Resposta: ${i.resposta}` });
    if (i.situacao === 'registrada') muted(c, cfg.agentAccess === 'write' ? 'Ainda não recebida: o agente precisa consultar.' : 'Com o acesso atual o agente não consegue marcar como recebida.');
    clickable(c, () => ui.openNote(i.path));
  }
  if (old.length) s.appendChild(history);

  const pending = index.proposals.filter((p) => p.situacao === 'pendente');
  const ps = section(root, 'Alterações propostas', pending.length);
  if (!pending.length) muted(ps, 'Nenhuma proposta aguardando.');
  for (const p of pending) proposal(ui, ps, p, originLabel(p.por, user));
}

function proposal(ui: Ui, parent: HTMLElement, p: Proposal, who: string): void {
  const { index } = ui;
  const target = index.activities.get(p.alvo) ?? index.projects.get(p.alvo);
  const c = parent.createDiv({ cls: 'gn-card' });
  c.dataset.id = p.id;
  c.createDiv({ cls: 'gn-card-title', text: `${who} propõe alterar ${!target ? p.alvo : target.kind === 'projeto' ? target.nome : target.titulo}` });
  if (p.motivo) c.createDiv({ text: p.motivo });
  const dl = c.createDiv({ cls: 'gn-fields' });
  for (const [k, v] of Object.entries(p.mudanca)) {
    const now = target ? (target as unknown as Record<string, unknown>)[k] : '';
    dl.createDiv({ cls: 'gn-muted', text: k });
    dl.createDiv({ text: `${String(now ?? '') || '—'} → ${String(v)}` });
  }
  if (target && target.rev !== p.revisao_alvo) c.createDiv({ cls: 'gn-reason', text: 'O item mudou depois da proposta: aprovar dará conflito. Compare e edite manualmente, ou rejeite.' });
  const bar = c.createDiv({ cls: 'gn-toolbar' });
  const decide = (ok: boolean) =>
    void ui.run(async () => {
      try {
        await ui.plugin.service.resolveProposal(p.id, ok, p.rev, ui.plugin.actor());
      } catch (e) {
        if (e instanceof NexusError && e.code === 'CONFLITO') throw new NexusError('CONFLITO', 'O item mudou desde a proposta; ela continua pendente.');
        throw e;
      }
    }, ok ? 'Proposta aplicada.' : 'Proposta rejeitada.');
  button(bar, 'check', 'Aprovar', () => decide(true));
  button(bar, 'x', 'Rejeitar', () => decide(false));
}
