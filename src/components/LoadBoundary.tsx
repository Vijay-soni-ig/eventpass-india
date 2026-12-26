import { Component, type ReactNode } from "react";

interface LoadBoundaryProps {
  children: ReactNode;
  /** Shown instead of the children after they failed to load or draw. */
  fallback: ReactNode;
  /** A new value shows the children again (another page, another try). */
  resetKey?: unknown;
  onError?: (error: unknown) => void;
}

/**
 * Keeps a part that could not be loaded, as with no internet, from taking the whole screen down with it: without a
 * boundary React removes everything.
 */
export class LoadBoundary extends Component<LoadBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }

  componentDidUpdate(previous: LoadBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
