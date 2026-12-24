/** The small project the interface tests and the pictures in the README use. */
const basket = `import { type Apple, ripe } from './apple'

/** Apples picked today, newest last. */
export class Basket {
  private apples: Apple[] = []

  add(apple: Apple) {
    this.apples.push(apple)
    return this.apples.length
  }

  /** The share of apples that can be eaten now. */
  ripeness(today = new Date()): number {
    const ready = this.apples.filter((a) => ripe(a, today))
    return ready.length / this.apples.length
  }

  label() {
    return \`\${this.apples.length} apples, \${Math.round(this.ripeness() * 100)}% ripe\`
  }
}
`
export const files = {
  'README.md': '# Orchard\n\nCounts apples and tells which ones are ripe.\n',
  'package.json': '{\n  "name": "orchard",\n  "type": "module",\n  "scripts": {\n    "start": "node src/main.ts",\n    "test": "node --test"\n  }\n}\n',
  'src/apple.ts': `export interface Apple {
  kind: 'elstar' | 'jonagold' | 'goudreinet'
  picked: Date
}

const days = { elstar: 7, jonagold: 14, goudreinet: 30 }

export function ripe(apple: Apple, today: Date): boolean {
  const age = (today.getTime() - apple.picked.getTime()) / 86_400_000
  return age >= days[apple.kind]
}
`,
  'src/basket.ts': basket,
  'src/main.ts': `import { Basket } from './basket'

const basket = new Basket()
basket.add({ kind: 'elstar', picked: new Date('2026-09-12') })
basket.add({ kind: 'goudreinet', picked: new Date() })

console.log(basket.label())
`,
}
export const edited = basket.replace("    const ready", '    if (this.apples.length === 0) return 0\n    const ready').replace('Apples picked today, newest last.', 'Apples picked today, the newest last.')
export const test = `import assert from 'node:assert'
import { test } from 'node:test'
import { Basket } from './basket.ts'

test('an empty basket is not ripe', () => {
  assert.equal(new Basket().ripeness(), 0)
})
`
export const output = '\r\n> start\r\n> node src/main.ts\r\n\r\n2 apples, 50% ripe\r\n'
