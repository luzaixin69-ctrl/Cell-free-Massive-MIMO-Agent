/** Minimal versioned subset of official Codex app-server 0.178.0-alpha.5 types.
 * Derived from `codex app-server generate-ts`; no generated runtime or auth data.
 * Re-generate into a temporary excluded folder to review an installed version.
 */
// This workbench has separate paths for official Codex and custom API providers.
// Scope the override to our subprocess. A gateway default can otherwise make
// account/read return {account: null, requiresOpenaiAuth: false} even after login.
export const officialProvider = 'openai';
export const officialServerArgs = ['app-server', '--listen', 'stdio://', '-c', `model_provider="${officialProvider}"`];
export type ThreadStartParams={model?:string;modelProvider:string;cwd:string;sandbox:'read-only'|'workspace-write';approvalPolicy:'on-request';baseInstructions:string};
export type SandboxPolicy={type:'readOnly';networkAccess:boolean}|{type:'workspaceWrite';writableRoots:string[];networkAccess:boolean;excludeTmpdirEnvVar:boolean;excludeSlashTmp:boolean};
export type TurnStartParams={threadId:string;cwd:string;approvalPolicy:'on-request';sandboxPolicy:SandboxPolicy;input:{type:'text';text:string;text_elements:unknown[]}[]};
export type ThreadItem={id:string;type:string;[key:string]:unknown};
export type ServerRequest={id:string|number;method:string;params:{threadId?:string;turnId?:string;itemId?:string;[key:string]:unknown}};
