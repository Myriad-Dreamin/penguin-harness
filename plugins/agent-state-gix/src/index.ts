/**
 * @penguinharness/agent-state-gix — gitoxide for the Agent State repository.
 *
 * Facade plugin (PRFC-0039): ships pure JS + `ifaces.json` and declares its platform-specific
 * native backing packages via `TargetFeature`. The installing machine expands `ifaces.json`
 * statically before download and installs only the backing package matching its target triple.
 */
import { Bind, Component, definePlugin, TargetFeature } from "@prismshadow/penguin-core/plugin";
import type { Deps, GitEngineSource } from "@prismshadow/penguin-core/plugin";
import { openGixGitEngine } from "./git-engine.js";

export { gixEngine, openGixEngine } from "./engine.js";
export { gixGitEngine, openGixGitEngine } from "./git-engine.js";
export { loadNative, nativePackageName } from "./binary.js";

@Component({
  depMatrix: [TargetFeature],
  deps: [
    { package: "@penguinharness/agent-state-gix-linux-x64-gnu@0.1.0", when: "target:linux-x64-gnu" },
    { package: "@penguinharness/agent-state-gix-linux-x64-musl@0.1.0", when: "target:linux-x64-musl" },
    { package: "@penguinharness/agent-state-gix-darwin-arm64@0.1.0", when: "target:darwin-arm64" },
    { package: "@penguinharness/agent-state-gix-win32-x64@0.1.0", when: "target:win32-x64" },
  ],
})
export class AgentStateGixDeps implements Deps {}

@Component({
  contributes: {
    // How the Plugins page shows this module (read from ifaces.json, never by booting it).
    "PluginLibraryModule.cards": [
      {
        id: "agent-state-gix.card",
        title: "gitoxide for Agent State",
        titleZh: "Agent State 的 gitoxide 引擎",
        descriptionZh:
          "PenguinHarness 的 Agent State 历史由 gitoxide 进程内写入与读回 Workbench 版本：无 Git 进程、无打包 Git 分发。",
        shortDescription: "Record workbench versions with gitoxide in-process.",
        shortDescriptionZh: "以 gitoxide 进程内记录 Workbench 版本。",
        icon: "icon.svg",
        preinstall: true,
        preinstallExistingProjects: false,
      },
    ],
    // The engine; its id also names its directory under the data root's `cache/`.
    "AgentStateHistoryModule.engines": [{ id: "agent-state-gix.engine", name: "agent-state-gix" }],
  },
})
export class AgentStateGix {
  @Bind("agent-state-gix.engine") engine!: GitEngineSource;

  setup() {
    this.engine = (host) => openGixGitEngine(host);
  }
}

export default definePlugin({
  modules: [AgentStateGix, AgentStateGixDeps],
});
