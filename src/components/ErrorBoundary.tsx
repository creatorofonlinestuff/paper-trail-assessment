import React from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { resetStudentSession } from '../utils/resetSession';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  onSwitchTeacher?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected workspace rendering error.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.scope || 'app'}] Caught render error:`, error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="profile-recovery-screen" role="alert">
        <section className="profile-recovery-card">
          <div className="eyebrow">
            <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            WORKSPACE RECOVERY
          </div>
          <h1>Something stalled while opening this view.</h1>
          <p className="error-recovery-msg">
            {this.state.errorMessage || 'A stale local exam cache or interrupted session stopped this screen from loading.'}
          </p>
          <div className="profile-recovery-actions">
            <button
              type="button"
              className="button primary"
              onClick={() => resetStudentSession(`error_boundary:${this.props.scope || 'app'}`)}
            >
              <Trash2 size={15} /> Clear Exam Cache &amp; Reset
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            >
              <RotateCcw size={15} /> Try again
            </button>
            {this.props.onSwitchTeacher && (
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: '' });
                  this.props.onSwitchTeacher?.();
                }}
              >
                Switch to Teacher view
              </button>
            )}
          </div>
        </section>
      </main>
    );
  }
}
