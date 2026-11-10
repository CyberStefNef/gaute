import { Component, type ReactNode } from 'react';
/** Import/initialization failures leave the sandbox free to select its browser fallback. */
export class GameScene3dBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
