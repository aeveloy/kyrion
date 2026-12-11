/** Last line of defense: a render crash shows this instead of a blank window. */
import { Component, type ReactNode } from "react";
import Kubo from "./Kubo";

export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Kubo mood="sweat" size={110} />
        <h1 className="text-2xl">Kubo tripped</h1>
        <p className="max-w-md text-muted">Something broke in Kyrion's window. Your servers and worlds are fine, and a running server keeps running.</p>
        <button type="button" className="rounded-xl bg-emerald px-6 py-2.5 font-head font-semibold text-canvas" onClick={() => window.location.reload()}>
          Reload Kyrion
        </button>
        <pre className="selectable max-h-32 max-w-xl overflow-auto rounded-lg bg-card p-3 text-left font-mono text-xs text-muted">{String(this.state.error.stack ?? this.state.error)}</pre>
      </div>
    );
  }
}
