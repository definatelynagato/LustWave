import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#fff9ee] p-6 text-[#2b2038]">
          <div className="retro-panel max-w-md space-y-3 rounded-3xl bg-white p-6 text-center">
            <h1 className="font-display text-xl font-bold text-[#ff5a79]">Oops, UI glitched lol</h1>
            <p className="rounded-xl border border-[#e6dcc8] bg-[#fff9ee] p-3 text-xs font-bold break-all">
              {this.state.error.message || String(this.state.error)}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="retro-btn cursor-pointer rounded-xl bg-[#ffd166] px-4 py-2 text-xs font-bold text-[#2b2038]"
            >
              Recover Screen
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
