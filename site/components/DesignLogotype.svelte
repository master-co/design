<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements'
  import light from '../../assets/brand/logo/master-design-horizontal-small-on-light.svg?url'
  import dark from '../../assets/brand/logo/master-design-horizontal-small-on-dark.svg?url'

  let { class: className, ...props }: SVGAttributes<SVGSVGElement> = $props()
</script>

<!-- The 20px header uses the small cut. Align the M and allow ascenders and descenders outside its box. -->
<svg {...props} class={className} viewBox="0 -122 823.676053 124" overflow="visible" role="img" aria-label="Master Design">
  <image x="0" y="-128" href={light} width="823.676053" height="164.597248" class="hidden@apply(--site-dark)" />
  <image x="0" y="-128" href={dark} width="823.676053" height="164.597248" class="hidden@apply(--site-light)" />
</svg>
