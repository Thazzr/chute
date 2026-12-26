import { Component, type ReactNode } from 'react';

interface FailureBoundaryProps {
  /** What stands in place of the children after one of them threw. */
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * Keeps a throw while drawing inside its children. It only shows; every caught failure is recorded
 * where the React root is made (renderApp). A boundary that has caught stays that way: whoever
 * wants the children drawn anew gives it a new key.
 */
export class FailureBoundary extends Component<FailureBoundaryProps, { failed: boolean }> {
  static getDerivedStateFromError() {
    return { failed: true };
  }

  state = { failed: false };

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
