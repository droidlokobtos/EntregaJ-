import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { logClientError } from '../lib/clientErrorLogger';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'Ocorreu um erro inesperado ao abrir esta tela.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed?.error) {
        readable = `Não foi possível concluir o acesso (${parsed.operationType} em ${parsed.path || 'recurso'}). Verifique sua conexão ou permissões.`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    void logClientError({
      source: 'react_boundary',
      message: error.message || 'React render error',
      stack: `${error.stack || ''}\n${info.componentStack || ''}`.slice(0, 1200),
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-[#FAFAF8] dark:bg-stone-950 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-7 space-y-4 text-center sm:text-left shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/50 text-[#EA1D2C] flex items-center justify-center mx-auto sm:mx-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="font-display text-xl font-extrabold text-stone-900 dark:text-stone-100">
              Algo interrompeu esta tela
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 break-words leading-relaxed">
              {this.state.message}
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 transition-colors min-h-[44px]"
              >
                <RotateCcw className="w-4 h-4" />
                Tentar de novo
              </button>
              <a
                href="/"
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-100 text-sm font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors min-h-[44px]"
              >
                <Home className="w-4 h-4" />
                Voltar ao início
              </a>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
