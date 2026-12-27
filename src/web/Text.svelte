<script lang="ts">
  // Text that shows what's used when it's left empty. It waits with that until you're done typing.
  import type { HTMLInputAttributes } from 'svelte/elements'

  const { value, enter, whole = false, keep = false, ...rest }: Omit<HTMLInputAttributes, 'value'> & {
    value: string
    enter: (text: string) => void
    /** Only takes over the text once it's complete. */
    whole?: boolean
    /** There's something wrong with it, so it stays for you to correct. */
    keep?: boolean
  } = $props()
  let draft = $state<string>()
</script>

<input type="text" {...rest} value={draft ?? value} oninput={event => {
  draft = event.currentTarget.value
  if (!whole) enter(draft)
}} onchange={event => whole && enter(event.currentTarget.value)} onblur={() => {
  if (!keep) draft = undefined
}}>
