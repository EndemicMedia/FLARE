import { Component, type ReactNode } from 'react';
import { clearLocalStorage } from '../utils/workflowPersistence';

/** Without this, a workflow that cannot be rendered leaves a blank page forever. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  reset = () => {
    clearLocalStorage();
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" style={{ padding: 32 }}>
        <p>The workflow could not be displayed: {this.state.error.message}</p>
        <button type="button" className="tb-btn outlined" onClick={this.reset}>
          Reset workflow
        </button>
      </div>
    );
  }
}
