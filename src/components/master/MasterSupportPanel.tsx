import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LifeBuoy,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import {
  createSupportTicket,
  listSupportTickets,
  recordMasterSupportAccess,
  updateSupportTicketStatus,
} from '../../lib/platformMasterService';
import {
  Store,
  SupportAccessLog,
  SupportTicket,
  SupportTicketStatus,
  SupportTicketType,
} from '../../types/domain';

interface MasterSupportPanelProps {
  stores: Store[];
  actorUid: string;
  actorName: string;
}

const TICKET_TYPE_LABELS: Record<SupportTicketType, string> = {
  ocorrencia: 'Ocorrência operacional',
  denuncia: 'Denúncia (loja ou entregador)',
  avaliacao_suspeita: 'Avaliação suspeita',
  disputa: 'Disputa de pedido',
  suporte_loja: 'Suporte ao lojista',
};

const TICKET_STATUS_LABELS: Record<SupportTicketStatus, string> = {
  aberto: 'ABERTO',
  em_analise: 'EM ANÁLISE',
  resolvido: 'RESOLVIDO',
  arquivado: 'ARQUIVADO',
};

export function MasterSupportPanel({
  stores,
  actorUid,
  actorName,
}: MasterSupportPanelProps) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [accessLogs, setAccessLogs] = useState<SupportAccessLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // New ticket form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newType, setNewType] = useState<SupportTicketType>('ocorrencia');
  const [newPriority, setNewPriority] = useState<'baixa' | 'media' | 'alta'>('media');
  const [newStoreId, setNewStoreId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  // Resolution notes per ticket
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});

  // Consented support access
  const [supportStoreId, setSupportStoreId] = useState('');
  const [supportReason, setSupportReason] = useState('');
  const [loggingAccess, setLoggingAccess] = useState(false);
  const [activeSupportStoreSlug, setActiveSupportStoreSlug] = useState<string | null>(null);

  const loadSupportData = useCallback(async () => {
    setLoading(true);
    try {
      const [ticketList, accessSnap] = await Promise.all([
        listSupportTickets(),
        getDocs(query(collection(db, 'supportAccessLogs'), orderBy('startedAt', 'desc'), limit(30))).catch(
          () => null
        ),
      ]);
      setTickets(ticketList);
      if (accessSnap) {
        setAccessLogs(accessSnap.docs.map((d) => d.data() as SupportAccessLog));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao carregar chamados de suporte.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSupportData();
  }, [loadSupportData]);

  const filteredTickets = useMemo(() => {
    if (statusFilter === 'all') return tickets;
    return tickets.filter((t) => t.status === statusFilter);
  }, [tickets, statusFilter]);

  const consentedStores = useMemo(
    () => stores.filter((s) => s.supportAccessConsent),
    [stores]
  );

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newDesc.trim()) return;
    setCreating(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const selectedStore = stores.find((s) => s.id === newStoreId);
      await createSupportTicket({
        type: newType,
        priority: newPriority,
        reporterUid: actorUid,
        reporterName: actorName,
        reporterRole: 'master',
        storeId: selectedStore?.id,
        storeName: selectedStore?.name,
        title: newTitle,
        description: newDesc,
      });
      setShowNewForm(false);
      setNewTitle('');
      setNewDesc('');
      setNewStoreId('');
      await loadSupportData();
      setFeedback('Ocorrência registrada com sucesso.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao registrar chamado.');
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateStatus = async (ticketId: string, nextStatus: SupportTicketStatus) => {
    setErrorMsg('');
    setFeedback('');
    try {
      await updateSupportTicketStatus({
        ticketId,
        status: nextStatus,
        resolutionNotes: resolutionDrafts[ticketId] || undefined,
        actorUid,
        actorName,
      });
      await loadSupportData();
      setFeedback(`Chamado atualizado para ${TICKET_STATUS_LABELS[nextStatus]} e auditado.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar chamado.');
    }
  };

  const handleStartConsentedAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    const store = stores.find((s) => s.id === supportStoreId);
    if (!store) return;
    setLoggingAccess(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await recordMasterSupportAccess({
        masterUid: actorUid,
        masterName: actorName,
        store,
        reason: supportReason,
      });
      setActiveSupportStoreSlug(store.slug);
      setSupportReason('');
      await loadSupportData();
      setFeedback(
        `Acesso de suporte autorizado e registrado em auditoria para "${store.name}".`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível registrar acesso de suporte.');
    } finally {
      setLoggingAccess(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold flex items-center gap-2">
            <LifeBuoy className="w-5 h-5 text-[#EA1D2C]" />
            Suporte, Moderação e Acesso Auditado
          </h2>
          <p className="text-xs text-stone-500">
            Central de ocorrências, denúncias, disputas de pedidos e acesso consentido às lojas com trilha de auditoria.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSupportData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => setShowNewForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
          >
            <Plus className="w-4 h-4" />
            {showNewForm ? 'Fechar' : 'Registrar ocorrência'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs font-semibold text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {showNewForm && (
        <form
          onSubmit={handleCreateTicket}
          className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4 text-xs"
        >
          <h3 className="font-display text-base font-bold">Nova ocorrência / moderação</h3>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">Categoria</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as SupportTicketType)}
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              >
                {Object.entries(TICKET_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Prioridade</label>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as 'baixa' | 'media' | 'alta')}
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              >
                <option value="baixa">Baixa</option>
                <option value="media">Média</option>
                <option value="alta">Alta</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Loja envolvida (opcional)</label>
              <select
                value={newStoreId}
                onChange={(e) => setNewStoreId(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              >
                <option value="">Geral da plataforma</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Assunto *</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ex.: Divergência em comprovante Pix relatada pelo cliente"
              className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Descrição detalhada *</label>
            <textarea
              required
              rows={3}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Detalhes do relato, evidências e contexto..."
              className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            />
          </div>
          <button
            type="submit"
            disabled={creating}
            className="px-5 py-2.5 min-h-[42px] rounded-xl bg-[#EA1D2C] text-white font-bold disabled:opacity-50"
          >
            {creating ? 'Salvando...' : 'Abrir chamado'}
          </button>
        </form>
      )}

      {/* Tickets List */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <MessageSquareWarning className="w-4 h-4 text-[#EA1D2C]" />
            Chamados & Moderação ({filteredTickets.length})
          </h3>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(['all', 'aberto', 'em_analise', 'resolvido', 'arquivado'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl font-semibold border ${
                  statusFilter === st
                    ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30 text-[#EA1D2C]'
                    : 'border-stone-200 dark:border-stone-700 text-stone-500'
                }`}
              >
                {st === 'all' ? 'Todos' : TICKET_STATUS_LABELS[st]}
              </button>
            ))}
          </div>
        </div>

        {filteredTickets.length === 0 ? (
          <p className="text-xs text-stone-500 py-6 text-center">
            Nenhum chamado encontrado para o filtro selecionado.
          </p>
        ) : (
          <div className="space-y-3">
            {filteredTickets.map((t) => (
              <div
                key={t.id}
                className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          t.priority === 'alta'
                            ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                            : t.priority === 'media'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : 'bg-stone-100 dark:bg-stone-800 text-stone-600'
                        }`}
                      >
                        PRIORIDADE {t.priority.toUpperCase()}
                      </span>
                      <span className="font-semibold text-stone-500">
                        {TICKET_TYPE_LABELS[t.type]}
                      </span>
                      {t.storeName && (
                        <span className="font-semibold text-stone-700 dark:text-stone-300">
                          · {t.storeName}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-stone-900 dark:text-stone-100">
                      {t.title}
                    </p>
                    <p className="text-stone-600 dark:text-stone-400 leading-relaxed">
                      {t.description}
                    </p>
                    <p className="text-[11px] text-stone-400">
                      Relatado por {t.reporterName} ({t.reporterRole})
                      {t.orderId ? ` · Pedido #${t.orderId.slice(-6)}` : ''}
                    </p>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                      t.status === 'resolvido'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : t.status === 'aberto'
                          ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                          : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                    }`}
                  >
                    {TICKET_STATUS_LABELS[t.status]}
                  </span>
                </div>

                {t.resolutionNotes && (
                  <p className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60 text-[11px] text-stone-600 dark:text-stone-300">
                    <strong>Parecer:</strong> {t.resolutionNotes}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={resolutionDrafts[t.id] || ''}
                    onChange={(e) =>
                      setResolutionDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    placeholder="Nota de resolução ou moderação..."
                    className="flex-1 min-w-[200px] px-3 py-1.5 min-h-[36px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  />
                  {t.status !== 'em_analise' && (
                    <button
                      type="button"
                      onClick={() => void handleUpdateStatus(t.id, 'em_analise')}
                      className="px-3 py-1.5 min-h-[36px] rounded-xl border border-amber-300 text-amber-700 dark:text-amber-300 font-semibold"
                    >
                      Em análise
                    </button>
                  )}
                  {t.status !== 'resolvido' && (
                    <button
                      type="button"
                      onClick={() => void handleUpdateStatus(t.id, 'resolvido')}
                      className="px-3 py-1.5 min-h-[36px] rounded-xl bg-emerald-600 text-white font-semibold"
                    >
                      Resolver
                    </button>
                  )}
                  {t.status !== 'arquivado' && (
                    <button
                      type="button"
                      onClick={() => void handleUpdateStatus(t.id, 'arquivado')}
                      className="px-3 py-1.5 min-h-[36px] rounded-xl border border-stone-200 dark:border-stone-700 text-stone-500 font-semibold"
                    >
                      Arquivar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Consented Store Support Access + Audit Trail */}
      <div className="grid lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleStartConsentedAccess}
          className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4 text-xs"
        >
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#EA1D2C]" />
            Acesso de Suporte com Consentimento da Loja
          </h3>
          <p className="text-stone-500 leading-relaxed">
            Para proteger a privacidade dos lojistas, o acesso de suporte só é permitido em estabelecimentos que ativaram <strong>"Autorizar acesso de suporte Master"</strong> em <code>/painel</code>. Todo acesso gera registro permanente.
          </p>

          <div>
            <label className="block font-semibold mb-1">
              Estabelecimento ({consentedStores.length} com consentimento ativo)
            </label>
            <select
              required
              value={supportStoreId}
              onChange={(e) => setSupportStoreId(e.target.value)}
              className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            >
              <option value="">Selecione uma loja...</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id} disabled={!s.supportAccessConsent}>
                  {s.name} {s.supportAccessConsent ? '✓ Consentimento ativo' : '— Sem consentimento'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">Motivo auditável do acesso *</label>
            <input
              type="text"
              required
              minLength={5}
              value={supportReason}
              onChange={(e) => setSupportReason(e.target.value)}
              placeholder="Ex.: Chamado #4812 — auxiliar na configuração da chave Pix"
              className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={loggingAccess || !supportStoreId}
              className="px-4 py-2.5 min-h-[42px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold disabled:opacity-50"
            >
              {loggingAccess ? 'Registrando...' : 'Registrar acesso de suporte'}
            </button>

            {activeSupportStoreSlug && (
              <Link
                to={`/r/${activeSupportStoreSlug}`}
                className="inline-flex items-center gap-1.5 text-[#EA1D2C] font-bold hover:underline"
              >
                Abrir loja auditada
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </form>

        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            Histórico de Acessos de Suporte ({accessLogs.length})
          </h3>
          {accessLogs.length === 0 ? (
            <p className="text-xs text-stone-500 py-6 text-center">
              Nenhum acesso de suporte registrado até o momento.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto text-xs">
              {accessLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200/70 dark:border-stone-700 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{log.storeName}</span>
                    <span className="font-mono text-[10px] text-stone-500">
                      {new Date(log.startedAt).toLocaleString('pt-BR')}
                    </span>
                  </div>
                  <p className="text-stone-600 dark:text-stone-300">{log.reason}</p>
                  <p className="text-[11px] text-stone-400">
                    Operador: {log.masterName} · Consentimento verificado
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
