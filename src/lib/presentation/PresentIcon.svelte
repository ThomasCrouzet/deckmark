<!-- The shared icon chunk is part of the startup graph. These two icons have one
     lazy consumer, so they stay in the presentation chunk. -->
<script lang="ts">
	let { name, size = 16 }: { name: 'clock' | 'pause'; size?: number } = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<path
		d={name === 'clock'
			? 'M12 22a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 8v5l3 2M9 2h6'
			: 'M8 5v14M16 5v14'}
	/>
</svg>
