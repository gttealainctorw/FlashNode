<script lang="ts">
  /** A proposed file shown as plain monospaced text inside a disclosure (never rendered as HTML). */
  let { path, content, open = false }: { path: string; content: string; open?: boolean } = $props();
</script>

<details class="code" {open}>
  <summary><span class="mono name">{path}</span> <span class="size tnum">{content.split('\n').length}</span></summary>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre class="mono" tabindex="0">{content}</pre>
</details>

<style>
  .code {
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    min-width: 0;
  }
  summary {
    display: flex;
    justify-content: space-between;
    gap: var(--s-3);
    padding: var(--s-2) var(--s-3);
    cursor: pointer;
    font-size: var(--fs-sm);
  }
  .name {
    overflow-wrap: anywhere;
  }
  .size {
    color: var(--text-2);
    white-space: nowrap;
  }
  pre {
    margin: 0;
    max-height: 300px;
    overflow: auto;
    padding: var(--s-3);
    border-top: 1px solid var(--border);
    font-size: 12.5px;
    line-height: 1.5;
  }
</style>
