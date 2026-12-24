<script lang="ts">
  /** A border that can be dragged, or moved with the arrow keys. */
  let { size = $bindable(), min, max, side, label }: { size: number; min: number; max: number; side: 'left' | 'right' | 'top'; label: string } = $props()
  const clamp = (n: number) => Math.round(Math.min(max, Math.max(min, n)))
  const sign = $derived(side === 'right' ? 1 : -1)

  function drag(e: PointerEvent) {
    const start = { at: side === 'top' ? e.clientY : e.clientX, size }
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    el.onpointermove = (m) => (size = clamp(start.size + sign * ((side === 'top' ? m.clientY : m.clientX) - start.at)))
    el.onpointerup = el.onpointercancel = () => (el.onpointermove = null)
  }
  function key(e: KeyboardEvent) {
    const step = { ArrowRight: 16, ArrowDown: 16, ArrowLeft: -16, ArrowUp: -16 }[e.key]
    if (step) (e.preventDefault(), (size = clamp(size + sign * step)))
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="handle {side}" role="separator" tabindex="0" aria-label={label} aria-orientation={side === 'top' ? 'horizontal' : 'vertical'} aria-valuenow={size} aria-valuemin={min} aria-valuemax={max} onpointerdown={drag} onkeydown={key}></div>
