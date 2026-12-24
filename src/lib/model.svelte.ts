import { api } from './api'
import { runOnce } from './terminal.svelte'
import { note } from './ui.svelte'

/** Whether the local model for suggestions can be used. */
class Model {
  running = $state(false)
  found = $state(false)
  name = $state('')
  async look() {
    const s = await api.completeStatus()
    Object.assign(this, { running: s.running, found: s.model, name: s.name })
  }
  async download() {
    const code = await runOnce(`ollama pull ${this.name}`, 'Download model')
    await this.look()
    if (code === 0) note('The model is ready. Suggestions appear while you type.')
  }
}
export const complete = new Model()
