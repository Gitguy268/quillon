/** The four styles are starting points for the same panels, nothing more. */
export type Side = 'files' | 'changes' | null
export type StyleId = 'calm' | 'familiar' | 'beginner' | 'agent'

export interface Style {
  name: string
  about: string
  side: Side
  terminal: boolean
  agent: boolean
  /** Chat gets the middle of the window. */
  agentMain: boolean
  /** Always show the tab strip, or only once two files are open. */
  tabs: 'always' | 'several'
  bigRun: boolean
  hints: boolean
}

export const styles: Record<StyleId, Style> = {
  calm: { name: 'Calm', about: 'Only your code. Panels come when you call them.', side: null, terminal: false, agent: false, agentMain: false, tabs: 'several', bigRun: false, hints: false },
  familiar: { name: 'Familiar', about: 'Files left, tabs above, terminal below.', side: 'files', terminal: true, agent: false, agentMain: false, tabs: 'always', bigRun: false, hints: false },
  beginner: { name: 'Beginner', about: 'A large Run button, starter projects and errors in plain words.', side: 'files', terminal: false, agent: false, agentMain: false, tabs: 'always', bigRun: true, hints: true },
  agent: { name: 'Agent first', about: 'Describe the change, then review it beside the chat.', side: null, terminal: false, agent: true, agentMain: true, tabs: 'several', bigRun: false, hints: false },
}
