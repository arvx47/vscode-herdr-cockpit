// The "Spaces & Agents" sidebar: a webview view that renders a ViewState (src/sidebar/viewState.ts)
// with media/sidebar.js (React, built from webview/sidebar) + media/panel.css. User actions come back as Herdr commands.
import * as vscode from 'vscode';
import * as crypto from 'crypto';
import type { ViewState } from './viewState';

export interface PanelAction {
  command: string;
  spaceId?: string;
  paneId?: string;
  /** A Claude Code account's key (a usage card's Set up plan limits…). */
  account?: string;
  /** `attention`: only agents in this state (the blocked or done counter). */
  status?: 'blocked' | 'done' | 'working';
  /** `reorder`: the space's pane ids in the order you dragged its rows into; `reorderSpaces`: one section's space ids. */
  order?: string[];
}

export class HerdrPanel implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'herdr.spaces';
  private view?: vscode.WebviewView;
  private state?: ViewState;
  private sent?: string;
  private subs: vscode.Disposable[] = [];
  private visibility = new vscode.EventEmitter<boolean>();
  private shownChanged = new vscode.EventEmitter<void>();
  /** The spaces whose rows the sidebar shows (unfolded); undefined until it says. */
  shownSpaces?: Set<string>;
  readonly onDidChangeShownSpaces = this.shownChanged.event;
  readonly onDidChangeVisibility = this.visibility.event;

  constructor(
    private extensionUri: vscode.Uri,
    private onAction: (a: PanelAction) => void,
  ) {}

  get visible(): boolean {
    return !!this.view?.visible;
  }

  set badge(b: vscode.ViewBadge | undefined) {
    if (this.view) this.view.badge = b;
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    this.sent = undefined;
    this.shownSpaces = undefined;
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    this.subs.push(
      view.webview.onDidReceiveMessage((m) => {
        if (m?.type === 'ready') {
          this.flush(true);
        } else if (m?.type === 'reorder' && typeof m.spaceId === 'string' && Array.isArray(m.order)) {
          this.onAction({ command: 'reorder', spaceId: m.spaceId, order: m.order.filter((id: unknown) => typeof id === 'string') });
        } else if (m?.type === 'shownSpaces' && Array.isArray(m.ids)) {
          this.shownSpaces = new Set(m.ids.filter((id: unknown) => typeof id === 'string'));
          this.shownChanged.fire();
        } else if (m?.type === 'reorderSpaces' && Array.isArray(m.order)) {
          this.onAction({ command: 'reorderSpaces', order: m.order.filter((id: unknown) => typeof id === 'string') });
        } else if (m?.type === 'cmd' && typeof m.command === 'string') {
          let account: string | undefined;
          if (typeof m.account === 'string') {
            account = m.account;
          }
          let status: 'blocked' | 'done' | 'working' | undefined;
          if (m.status === 'blocked' || m.status === 'done' || m.status === 'working') {
            status = m.status;
          }
          this.onAction({ command: m.command, spaceId: m.spaceId, paneId: m.paneId, account, status });
        }
      }),
      view.onDidChangeVisibility(() => {
        if (view.visible) this.flush(true);
        this.visibility.fire(view.visible);
      }),
      view.onDidDispose(() => {
        this.view = undefined;
        this.visibility.fire(false);
      }),
    );
    this.visibility.fire(view.visible);
  }

  update(state: ViewState) {
    this.state = state;
    this.flush(false);
  }

  /** Post the latest state unless the webview already has it. */
  private flush(force: boolean) {
    if (!this.view || !this.state) return;
    const json = JSON.stringify(this.state);
    if (!force && json === this.sent) return;
    this.sent = json;
    this.view.webview.postMessage({ type: 'state', state: this.state });
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const uri = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(media, ...p));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${uri('codicons', 'codicon.css')}" rel="stylesheet">
<link href="${uri('panel.css')}" rel="stylesheet">
<title>Herdr</title>
</head>
<body>
<main id="app" aria-label="Herdr spaces and agents"></main>
<script nonce="${nonce}" src="${uri('agent-icons.js')}"></script>
<script nonce="${nonce}" src="${uri('sidebar.js')}"></script>
</body>
</html>`;
  }

  dispose() {
    for (const s of this.subs) s.dispose();
    this.visibility.dispose();
    this.shownChanged.dispose();
  }
}
