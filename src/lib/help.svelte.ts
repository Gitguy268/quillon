import { platform } from './run'

export type HelpState = { state: 'starting' | 'ready' | 'missing' } | { state: 'stopped' | 'failed'; reason: string }
/** Per language server, for the status line. */
export const helpState = $state<Record<string, HelpState>>({})

export const serverNames: Record<string, string> = {
  typescript: 'TypeScript', python: 'Python', rust: 'Rust', go: 'Go', cpp: 'C and C++', swift: 'Swift', html: 'HTML', css: 'CSS', json: 'JSON',
}
const clang = { mac: 'xcode-select --install', windows: 'winget install LLVM.LLVM', linux: 'sudo apt install clangd' }[platform]
const web = 'npm install -g vscode-langservers-extracted'
export const installCommand: Record<string, string> = {
  typescript: 'npm install -g typescript', python: 'npm install -g basedpyright', rust: 'rustup component add rust-analyzer',
  go: 'go install golang.org/x/tools/gopls@latest', cpp: clang, swift: platform === 'mac' ? 'xcode-select --install' : '', html: web, css: web, json: web,
}
