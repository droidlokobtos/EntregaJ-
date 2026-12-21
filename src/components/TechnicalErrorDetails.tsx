import React, { useState } from 'react';
import { Bug, Check, Copy, FlaskConical, Loader2, ShieldAlert, Trash2 } from 'lucide-react';
import {
  OrderDiagnosticRunReport,
  runOrderRuleDiagnostics,
} from '../lib/orderDiagnosticService';
import { PermissionErrorDiagnostic } from '../lib/permissionDiagnostics';

interface TechnicalErrorDetailsProps {
  diagnostic: PermissionErrorDiagnostic | null | undefined;
  role?: string;
  isMaster?: boolean;
}

/**
 * Collapsible technical diagnostics panel for permission-denied failures.
 * Strictly visible ONLY in DEV mode or to authenticated Master users.
 * The interactive "Diagnóstico de pedido" runner is STRICTLY restricted to DEV + Master
 * (disabled by default in production builds).
 * NEVER displays PII (only field names, document paths, operation, auth flags, and step).
 */
export function TechnicalErrorDetails({
  diagnostic,
  role,
  isMaster = false,
}: TechnicalErrorDetailsProps) {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'summary' | 'diag'>('summary');
  const [runningDiag, setRunningDiag] = useState(false);
  const [diagReport, setDiagReport] = useState<OrderDiagnosticRunReport | null>(null);
  const [diagError, setDiagError] = useState('');

  if (!diagnostic) return null;
  if (!import.meta.env.DEV && !isMaster) return null;

  const canRunOrderDiag = Boolean(import.meta.env.DEV && isMaster && diagnostic.devReplayContext);
  const effectiveRole = role || diagnostic.role;

  const sanitizedReport = {
    etapa: diagnostic.step,
    operacao: diagnostic.operation,
    caminho: diagnostic.path,
    uid: diagnostic.uid,
    anonimo: diagnostic.isAnonymous,
    emailVerificado: diagnostic.emailVerified,
    papel: effectiveRole,
    codigoErro: diagnostic.errorCode,
    camposEnviados: diagnostic.fieldNames,
    ...(diagnostic.writePlan
      ? {
          planoTransacao: diagnostic.writePlan.map((w) => ({
            etapa: w.step,
            operacao: w.operation,
            caminho: w.path,
            campos: w.fieldNames,
          })),
        }
      : {}),
    ...(diagReport
      ? {
          diagnosticoIsolado: {
            executadoEm: diagReport.ranAt,
            loja: diagReport.storeId,
            origem: diagReport.orderSource,
            passos: diagReport.rows.map((r) => ({
              passo: r.label,
              caminho: r.path,
              operacao: r.operation,
              resultado: r.status,
              codigoErro: r.errorCode,
              uid: r.uid,
              anonimo: r.isAnonymous,
              papel: r.role,
              campos: r.fieldNames,
              condicoesProvaveis: r.probableRuleConditions,
              ...(r.exactRuleLine ? { linhaRegra: r.exactRuleLine } : {}),
            })),
            limpeza: diagReport.cleanup,
            ...(diagReport.rulesApiReport ? { rulesApi: diagReport.rulesApiReport } : {}),
          },
        }
      : {}),
    horario: diagnostic.timestamp,
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(sanitizedReport, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleRunDiagnostics = async (withRulesApi: boolean) => {
    if (!canRunOrderDiag || !diagnostic.devReplayContext || runningDiag) return;
    setActiveTab('diag');
    setRunningDiag(true);
    setDiagError('');
    try {
      const report = await runOrderRuleDiagnostics({
        context: diagnostic.devReplayContext,
        isMaster,
        role: effectiveRole,
        callRulesTestApi: withRulesApi,
      });
      setDiagReport(report);
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Falha ao executar diagnóstico isolado.');
    } finally {
      setRunningDiag(false);
    }
  };

  return (
    <details
      data-testid="technical-error-details"
      className="mt-2 rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-3 text-xs text-stone-800 dark:text-stone-200"
    >
      <summary className="cursor-pointer font-semibold text-red-700 dark:text-red-300 flex items-center justify-between gap-2 select-none">
        <span className="inline-flex items-center gap-1.5">
          <Bug className="w-3.5 h-3.5 shrink-0" />
          Detalhes técnicos ({diagnostic.step})
        </span>
        <span className="text-[10px] font-mono uppercase tracking-wider opacity-75">
          {import.meta.env.DEV ? 'DEV' : 'MASTER'}
        </span>
      </summary>

      <div className="mt-3 space-y-2.5 border-t border-red-200/70 dark:border-red-900/50 pt-2.5">
        {canRunOrderDiag && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-red-200/60 dark:border-red-900/40">
            <div className="inline-flex rounded-lg bg-white/80 dark:bg-stone-900/80 border border-stone-200 dark:border-stone-800 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setActiveTab('summary')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  activeTab === 'summary'
                    ? 'bg-red-600 text-white'
                    : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                }`}
              >
                Resumo do erro
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('diag')}
                className={`px-2.5 py-1 rounded-md transition-colors inline-flex items-center gap-1 ${
                  activeTab === 'diag'
                    ? 'bg-red-600 text-white'
                    : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                }`}
              >
                <FlaskConical className="w-3 h-3" />
                Diagnóstico de pedido
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={runningDiag}
                onClick={() => void handleRunDiagnostics(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-[11px] font-semibold hover:opacity-90 disabled:opacity-50"
              >
                {runningDiag ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="w-3.5 h-3.5" />
                )}
                Executar diagnóstico isolado (diag_*)
              </button>
              <button
                type="button"
                disabled={runningDiag}
                onClick={() => void handleRunDiagnostics(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-[11px] font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                + Testar Rules API (linha exata)
              </button>
            </div>
          </div>
        )}

        {activeTab === 'summary' && (
          <div className="space-y-2.5 font-mono text-[11px]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <div>
                <span className="text-stone-500">Etapa: </span>
                <strong className="break-all">{diagnostic.step}</strong>
              </div>
              <div>
                <span className="text-stone-500">Operação: </span>
                <strong>{diagnostic.operation}</strong>
              </div>
              <div className="sm:col-span-2">
                <span className="text-stone-500">Caminho: </span>
                <strong className="break-all">{diagnostic.path}</strong>
              </div>
              <div>
                <span className="text-stone-500">UID: </span>
                <strong className="break-all">{diagnostic.uid || 'null (não autenticado)'}</strong>
              </div>
              <div>
                <span className="text-stone-500">Anônimo: </span>
                <strong>{diagnostic.isAnonymous ? 'Sim' : 'Não'}</strong>
              </div>
              <div>
                <span className="text-stone-500">E-mail verificado: </span>
                <strong>{diagnostic.emailVerified ? 'Sim' : 'Não'}</strong>
              </div>
              <div>
                <span className="text-stone-500">Papel: </span>
                <strong>{effectiveRole}</strong>
              </div>
              <div className="sm:col-span-2">
                <span className="text-stone-500">Código: </span>
                <strong>{diagnostic.errorCode}</strong>
              </div>
            </div>

            {diagnostic.fieldNames.length > 0 && (
              <div>
                <p className="text-stone-500 mb-1">Nomes dos campos enviados (sem dados pessoais):</p>
                <div className="p-2 rounded-xl bg-white/80 dark:bg-stone-900/70 border border-stone-200 dark:border-stone-800 break-words leading-relaxed">
                  {diagnostic.fieldNames.join(', ')}
                </div>
              </div>
            )}

            {diagnostic.writePlan && diagnostic.writePlan.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-stone-500">
                  Operações na transação ({diagnostic.writePlan.length}):
                </p>
                {diagnostic.writePlan.map((w, idx) => (
                  <div
                    key={`${w.step}_${idx}`}
                    className="p-2 rounded-xl bg-white/80 dark:bg-stone-900/70 border border-stone-200 dark:border-stone-800 space-y-0.5"
                  >
                    <div className="font-bold break-all">
                      {idx + 1}. [{w.operation}] {w.path} ({w.step})
                    </div>
                    {w.fieldNames.length > 0 && (
                      <div className="text-[10px] text-stone-600 dark:text-stone-400 break-words">
                        Campos: {w.fieldNames.join(', ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'diag' && canRunOrderDiag && (
          <div className="space-y-2.5">
            {diagError && (
              <div className="p-2.5 rounded-xl bg-red-100/80 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 text-[11px]">
                {diagError}
              </div>
            )}

            {!diagReport && !runningDiag && !diagError && (
              <p className="text-[11px] text-stone-600 dark:text-stone-300">
                Clique em <strong>Executar diagnóstico isolado (diag_*)</strong> para gravar cada
                documento separadamente usando o mesmo payload que falhou (com IDs temporários{' '}
                <code>diag_*</code> e limpeza automática ao final).
              </p>
            )}

            {runningDiag && (
              <div className="flex items-center gap-2 py-4 justify-center text-[11px] text-stone-600 dark:text-stone-300">
                <Loader2 className="w-4 h-4 animate-spin" />
                Executando gravações isoladas + limpeza automática...
              </div>
            )}

            {diagReport && (
              <div className="space-y-2.5">
                {diagReport.rulesApiReport && (
                  <div className="p-2 rounded-xl bg-white/90 dark:bg-stone-900/80 border border-stone-200 dark:border-stone-800 text-[11px] font-mono">
                    {diagReport.rulesApiReport.available ? (
                      <div>
                        <strong>Rules API publicado:</strong> {diagReport.rulesApiReport.rulesetName}{' '}
                        (atualizado em {diagReport.rulesApiReport.releaseUpdateTime || 'n/d'})
                      </div>
                    ) : (
                      <div className="text-amber-700 dark:text-amber-300">
                        Rules API (testRuleset) indisponível neste ambiente:{' '}
                        {diagReport.rulesApiReport.error || 'Cloud Function não publicada'}
                      </div>
                    )}
                  </div>
                )}

                <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950">
                  <table className="w-full text-left border-collapse text-[11px] font-mono">
                    <thead>
                      <tr className="bg-stone-100 dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800">
                        <th className="p-2 font-bold">Passo / Caminho</th>
                        <th className="p-2 font-bold">Op.</th>
                        <th className="p-2 font-bold">Resultado</th>
                        <th className="p-2 font-bold">Erro</th>
                        <th className="p-2 font-bold">Sessão</th>
                        <th className="p-2 font-bold">Campos &amp; Regra Provável</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diagReport.rows.map((row) => (
                        <tr
                          key={row.stepId}
                          className="border-b border-stone-100 dark:border-stone-900 align-top"
                        >
                          <td className="p-2 max-w-[200px]">
                            <div className="font-semibold text-stone-900 dark:text-stone-100">
                              {row.label}
                            </div>
                            <div className="text-[10px] text-stone-500 break-all">{row.path}</div>
                          </td>
                          <td className="p-2 whitespace-nowrap">{row.operation}</td>
                          <td className="p-2 whitespace-nowrap">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded font-bold text-[10px] ${
                                row.status === 'PERMITIDO'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : row.status === 'NEGADO'
                                    ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                                    : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td className="p-2 whitespace-nowrap text-[10px]">{row.errorCode}</td>
                          <td className="p-2 text-[10px] whitespace-nowrap">
                            <div>uid: {row.uid ? `${row.uid.slice(0, 8)}…` : 'null'}</div>
                            <div>anon: {row.isAnonymous ? 'sim' : 'não'}</div>
                            <div>papel: {row.role}</div>
                          </td>
                          <td className="p-2 max-w-[320px] space-y-1">
                            {row.fieldNames.length > 0 && (
                              <div className="text-[10px] text-stone-600 dark:text-stone-400 break-words">
                                <strong>Campos:</strong> {row.fieldNames.join(', ')}
                              </div>
                            )}
                            {row.exactRuleLine && (
                              <div className="text-[10px] text-amber-700 dark:text-amber-300 font-bold">
                                Linha exata (Rules API): {row.exactRuleLine}
                              </div>
                            )}
                            {row.probableRuleConditions.length > 0 && (
                              <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-red-700 dark:text-red-300 font-sans">
                                {row.probableRuleConditions.map((cond, i) => (
                                  <li key={i}>{cond}</li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-stone-600 dark:text-stone-400 bg-white/80 dark:bg-stone-900/70 p-2 rounded-xl border border-stone-200 dark:border-stone-800">
                  <span className="inline-flex items-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5 text-emerald-600" />
                    Limpeza automática: {diagReport.cleanup.removed.length}/
                    {diagReport.cleanup.attempted} documento(s) diag_* removidos
                  </span>
                  {diagReport.cleanup.failed.length > 0 && (
                    <span className="text-amber-700 dark:text-amber-300">
                      Falhas na limpeza: {diagReport.cleanup.failed.length}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-[11px] font-sans font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Diagnóstico copiado
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copiar diagnóstico (sem PII)
              </>
            )}
          </button>
        </div>
      </div>
    </details>
  );
}
