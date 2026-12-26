import { Component, type ReactNode } from "react";

interface LoadBoundaryProps {
  children: ReactNode;
  /** Shown instead of the children after they failed to load or draw. */
  fallback: ReactNode | ((error: unknown) => ReactNode);
  /** A new value shows the children again (another page, another try). */
  resetKey?: unknown;
  onError?: (error: unknown) => void;
}

/**
 * Keeps a part that could not be loaded, as with no internet, from taking the whole screen down with it: without a
 * boundary React removes everything.
 */
export class LoadBoundary extends Component<LoadBoundaryProps, { failed: boolean; error?: unknown }> {
  state: { failed: boolean; error?: unknown } = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }

  componentDidUpdate(previous: LoadBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false, error: undefined });
  }

  render() {
    const { fallback, children } = this.props;
    if (!this.state.failed) return children;
    return typeof fallback === "function" ? fallback(this.state.error) : fallback;
  }
}
