// The kit's SceneView behind an error boundary (#102): without WebGL (no GPU, a VM, remote desktop, a blocklisted
// driver) THREE.WebGLRenderer throws in SceneView's effect, and uncaught it unmounts the whole page. Here only the 3D
// view says so; the Flow, the Board and runs go on. Plain .ts (no JSX): host.ts exports it, and Node's tests load host.ts.
import { SceneView } from "@paperboatlab/ui/stage";
import { Component, createElement as h, type ComponentProps } from "react";

export class Scene3D extends Component<ComponentProps<typeof SceneView>, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return h(SceneView, this.props);
    return h(
      "p",
      { className: "canvas-empty scene-off", role: "status" },
      h(
        "span",
        null,
        h("b", null, "3D view unavailable: WebGL could not start."),
        h("br"),
        "Turn on hardware acceleration or update the graphics driver; the flow, the Board and runs still work.",
      ),
    );
  }
}
