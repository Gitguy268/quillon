<script lang="ts" module>
  const shapes = {
    files: 'M3 4.5h4l1.5 2H15v8H3z',
    changes: 'M5 3.5v11M5 11c5 0 8-1.500 8-5M13 6V3.500M3 5.500l2-2 2 2',
    terminal: 'M3 4.500l4 4-4 4M9 13h6',
    agent: 'M3 4h12v8H9l-3.500 3V12H3z',
    search: 'M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3zM11.600 11.600L15.500 15.500',
    run: 'M5 3.500l10 5.500-10 5.500z',
    stop: 'M4.500 4.500h9v9h-9z',
    close: 'M4.500 4.500l9 9M13.500 4.500l-9 9',
    plus: 'M9 3.500v11M3.500 9h11',
    open: 'M7 4.500l4.500 4.500L7 13.500',
    send: 'M9 15V4M4.500 8L9 3.500 13.500 8',
    down: 'M4.500 7L9 11.500 13.500 7',
    settings: 'M3 5.500h6M12.500 5.500H15M3 12.500h2.500M9 12.500h6M10.750 3.750v3.500M7.250 10.750v3.500',
    check: 'M3.500 9.500l3.500 3.500 7.500-8',
  }
  export type IconName = keyof typeof shapes
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props()
</script>

<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d={shapes[name]} /></svg>
