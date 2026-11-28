import * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs";

function detectPackageManager(projectDirectory: string): string {
  if (fs.existsSync(path.join(projectDirectory, "pnpm-lock.yaml"))) {
    return "pnpm";
  }

  if (fs.existsSync(path.join(projectDirectory, "yarn.lock"))) {
    return "yarn";
  }

  if (
    fs.existsSync(path.join(projectDirectory, "bun.lock")) ||
    fs.existsSync(path.join(projectDirectory, "bun.lockb"))
  ) {
    return "bun";
  }

  return "npm";
}

interface ScriptNode {
  label: string;
  description?: string;
  tooltip?: string;
  children?: ScriptNode[];
  packageJsonPath?: string;
  scriptName?: string;
}

class ScriptProvider implements vscode.TreeDataProvider<ScriptNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<
    ScriptNode | undefined | void
  >();

  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private roots: ScriptNode[] = [];

  getTreeItem(element: ScriptNode): vscode.TreeItem {
    const item = new vscode.TreeItem(
      element.label,
      element.children
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None,
    );

    item.description = element.description;
    item.tooltip = element.tooltip;

    item.iconPath = new vscode.ThemeIcon(element.children ? "folder" : "play");

    if (element.scriptName && element.packageJsonPath) {
      item.command = {
        command: "scriptdock.runScript",
        title: "Run Script",
        arguments: [element.packageJsonPath, element.scriptName],
      };
    }

    return item;
  }

  async getChildren(element?: ScriptNode): Promise<ScriptNode[]> {
    if (element) {
      return element.children ?? [];
    }

    return this.roots;
  }

  async refresh(): Promise<void> {
    this.roots = [];

    const workspaceFolders = vscode.workspace.workspaceFolders;

    if (!workspaceFolders) {
      this.onDidChangeTreeDataEmitter.fire();
      return;
    }

    const packageFiles = await vscode.workspace.findFiles(
      "**/package.json",
      "**/{node_modules,.git,dist,build}/**",
    );

    for (const file of packageFiles) {
      try {
        const content = await vscode.workspace.fs.readFile(file);
        const packageJson = JSON.parse(Buffer.from(content).toString("utf8"));

        const scripts = packageJson.scripts;

        if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
          continue;
        }

        const scriptNodes: ScriptNode[] = Object.entries(scripts)
          .filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          )
          .map(([name, command]) => ({
            label: name,
            description: command,
            tooltip: `Click to run: npm run ${name}`,
            packageJsonPath: file.fsPath,
            scriptName: name,
          }));

        if (scriptNodes.length === 0) {
          continue;
        }

        const workspaceFolder = vscode.workspace.getWorkspaceFolder(file);

        const packageDirectory = path.dirname(file.fsPath);

        const relativePath = workspaceFolder
          ? path.relative(workspaceFolder.uri.fsPath, packageDirectory)
          : packageDirectory;

        const folderName =
          relativePath === "" ? "ROOT" : relativePath.toUpperCase();

        this.roots.push({
          label: folderName,
          description: packageJson.name,
          children: scriptNodes,
        });
      } catch (error) {
        console.error(`ScriptDock: Could not read ${file.fsPath}`, error);
      }
    }

    this.roots.sort((a, b) => a.label.localeCompare(b.label));

    this.onDidChangeTreeDataEmitter.fire();
  }
}

export function activate(context: vscode.ExtensionContext) {
  const provider = new ScriptProvider();

  const runScriptCommand = vscode.commands.registerCommand(
    "scriptdock.runScript",
    (packageJsonPath: string, scriptName: string) => {
      const workingDirectory = path.dirname(packageJsonPath);

      const packageManager = detectPackageManager(workingDirectory);

      let command: string;

      switch (packageManager) {
        case "pnpm":
          command = `pnpm run "${scriptName}"`;
          break;

        case "yarn":
          command = `yarn "${scriptName}"`;
          break;

        case "bun":
          command = `bun run "${scriptName}"`;
          break;

        default:
          command = `npm run "${scriptName}"`;
      }

      const terminal = vscode.window.createTerminal({
        name: `ScriptDock: ${scriptName}`,
        cwd: workingDirectory,
      });

      terminal.show();
      terminal.sendText(command);
    },
  );

  const treeView = vscode.window.createTreeView("scriptdock.scripts", {
    treeDataProvider: provider,
  });

  const refreshCommand = vscode.commands.registerCommand(
    "scriptdock.refresh",
    () => provider.refresh(),
  );

  const watcher = vscode.workspace.createFileSystemWatcher("**/package.json");

  const onCreate = watcher.onDidCreate(() => void provider.refresh());
  const onChange = watcher.onDidChange(() => void provider.refresh());
  const onDelete = watcher.onDidDelete(() => void provider.refresh());

  context.subscriptions.push(
    treeView,
    refreshCommand,
    runScriptCommand,
    watcher,
    onCreate,
    onChange,
    onDelete,
  );

  provider.refresh();
}

export function deactivate() {}
