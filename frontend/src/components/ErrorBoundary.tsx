import { Component, type ErrorInfo, type ReactNode } from 'react';
import { SITE_NAME } from '../lib/site';

/** Keeps one broken page from blanking the whole app. Reset on navigation via `key`. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-xl px-4 py-28 text-center">
        <p className="font-mono text-xs uppercase tracking-[0.08em] text-ink-3">Short circuit</p>
        <h1 className="display mt-3 text-[2.6rem] text-ink">Something on this page broke.</h1>
        <p className="mt-3 text-ink-2">The rest of {SITE_NAME} is fine. Try going back, or reload.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="pressable mt-8 h-11 rounded-full bg-ink px-5 text-[15px] font-medium text-bg"
        >
          Reload
        </button>
      </div>
    );
  }
}
