<script lang="ts">
  // Pestaña de grupo, como Termius: a la izquierda la lista de terminales con su estado y a
  // la derecha la elegida. Todas quedan montadas, asi no se pierde ninguna sesion al cambiar.
  // Arriba de la lista, el nombre del grupo (clic en el lapiz o doble clic para cambiarlo). El
  // borde entre la lista y la terminal se arrastra para cambiar el ancho de la lista.
  import { LoaderCircle, Pencil, SquareArrowOutUpRight, SquareTerminal, X } from "@lucide/svelte";
  import TermPane from "./TermPane.svelte";
  import ConnState from "./ConnState.svelte";
  import { closeMember, type TermTab } from "../lib/state.svelte";
  import { popMember } from "../lib/tiles.svelte";
  import { prefs } from "../lib/prefs.svelte";
  import { tabStyle } from "../lib/hostcolors.svelte";
  import { pop } from "../lib/motion";

  let { tab, active }: { tab: TermTab; active: boolean } = $props();

  const members = $derived(tab.members ?? []);
  const status = (m: TermTab) => (m.connecting ? "Connecting" : m.alive ? "Connected" : "Disconnected");

  // Flechas arriba/abajo en la lista cambian de terminal.
  function onKey(e: KeyboardEvent) {
    if (editing) return;
    const i = members.findIndex((m) => m.key === tab.activeMember);
    if (e.key === "ArrowDown" && i < members.length - 1) tab.activeMember = members[i + 1].key;
    else if (e.key === "ArrowUp" && i > 0) tab.activeMember = members[i - 1].key;
    else return;
    e.preventDefault();
  }

  // ---- cambiar el nombre del grupo

  let editing = $state(false);
  let draft = $state("");
  function rename() {
    draft = tab.title;
    editing = true;
  }
  function commit() {
    if (!editing) return;
    editing = false;
    const v = draft.trim();
    if (v) tab.title = v;
  }
  function renameKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") editing = false;
  }
  // Recien creado desde "Add to group → New group": el nombre ya abierto para escribirlo.
  $effect(() => {
    if (!tab.rename) return;
    tab.rename = false;
    rename();
  });
  const focusSelect = (el: HTMLInputElement) => {
    el.focus();
    el.select();
  };

  // ---- ancho de la lista: arrastrando el borde

  const MIN_W = 170;
  const MAX_W = 520;
  let listW = $state(Math.min(MAX_W, Math.max(MIN_W, prefs.term.groupListW || 250)));
  let resizing = $state(false);
  function gutterDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    resizing = true;
    const sx = e.clientX;
    const sw = listW;
    const move = (ev: PointerEvent) => (listW = Math.min(MAX_W, Math.max(MIN_W, sw + ev.clientX - sx)));
    const up = () => {
      resizing = false;
      // Se guarda al soltar (las otras pestañas de grupo lo toman al abrirse).
      prefs.term.groupListW = Math.round(listW);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }
</script>

<div class="ws" class:resizing style="grid-template-columns: {listW}px minmax(0, 1fr)">
  <div class="list card" role="listbox" tabindex="0" aria-label={tab.title} onkeydown={onKey}>
    <header>
      {#if editing}
        <input class="rename" bind:value={draft} onkeydown={renameKey} onblur={commit} use:focusSelect aria-label="Group name" />
      {:else}
        <span class="title ellipsis" role="heading" aria-level="2" title="Double click to rename" ondblclick={rename}>{tab.title}</span>
        <span class="count">· {members.length}</span>
        <button class="edit" title="Rename" aria-label="Rename the group" onclick={rename}><Pencil size={12} /></button>
      {/if}
    </header>
    {#each members as m (m.key)}
      <div
        class="item"
        class:on={m.key === tab.activeMember}
        class:solo={members.length < 2}
        role="option"
        aria-selected={m.key === tab.activeMember}
        tabindex="-1"
        onclick={() => (tab.activeMember = m.key)}
        onkeydown={() => {}}
        onauxclick={(e) => e.button === 1 && closeMember(tab, m.key)}
        oncontextmenu={(e) => {
          // El mismo menu que el clic derecho en una pestaña, pero de esta terminal (lo dibuja
          // Titlebar, que tiene los mismos datos y acciones).
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("ethereon:member-menu", { detail: { tab: tab.key, member: m.key, x: e.clientX, y: e.clientY } }));
        }}
        in:pop={{ start: 0.9 }}
      >
        <span class="ic" class:dead={!m.alive && !m.connecting}><SquareTerminal size={14} /></span>
        <span class="txt">
          <span class="name ellipsis">{m.title}</span>
          <span class="st" class:bad={!m.alive && !m.connecting}>
            {status(m)}{#if m.connecting}<LoaderCircle size={11} class="spin" />{/if}
          </span>
        </span>
        {#if members.length > 1}
          <button class="x" title="Open in its own tab" aria-label="Open {m.title} in its own tab" onclick={(e) => (e.stopPropagation(), popMember(tab, m.key))}>
            <SquareArrowOutUpRight size={13} />
          </button>
        {/if}
        <button class="x" title="Close" aria-label="Close {m.title}" onclick={(e) => (e.stopPropagation(), closeMember(tab, m.key))}>
          <X size={13} />
        </button>
      </div>
    {/each}
  </div>
  <div class="gutter" role="separator" aria-orientation="vertical" aria-label="Resize the list" style="left: {12 + listW}px" onpointerdown={gutterDown}></div>
  <div class="panes">
    {#each members as m (m.key)}
      <div class="member" class:shown={m.key === tab.activeMember} style={tabStyle(m)}>
        <TermPane tab={m} active={active && m.key === tab.activeMember} shown={active && m.key === tab.activeMember} />
        <div class="state">
          <ConnState {m} onretry={() => window.dispatchEvent(new CustomEvent("ethereon:refresh", { detail: m.key }))} />
        </div>
      </div>
    {/each}
  </div>
</div>

<style>
  .ws {
    position: relative;
    height: 100%;
    display: grid;
    gap: 0;
    padding: 12px 0 0 12px;
    min-height: 0;
  }
  .ws.resizing {
    cursor: col-resize;
    user-select: none;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 8px;
    margin-bottom: 12px;
    overflow: auto;
    outline: none;
  }
  header {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 26px;
    padding: 0 4px 8px 8px;
    font-size: 12.5px;
  }
  .title {
    font-weight: 650;
    color: var(--text-2);
    min-width: 0;
  }
  .count {
    color: var(--text-3);
    flex: none;
  }
  .edit {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-left: auto;
    flex: none;
    border-radius: 5px;
    color: var(--text-3);
    opacity: 0;
    transition: opacity 0.12s;
  }
  header:hover .edit,
  .edit:focus-visible {
    opacity: 1;
  }
  .edit:hover {
    background: var(--hover);
    color: var(--text);
  }
  .rename {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    font-size: 12.5px;
    font-weight: 650;
  }
  .item {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) 22px 22px;
    align-items: center;
    gap: 4px 8px;
    padding: 7px 6px 7px 8px;
    border-radius: var(--radius-sm);
    cursor: default;
  }
  .item.solo {
    grid-template-columns: 18px minmax(0, 1fr) 22px;
  }
  .item:hover {
    background: var(--hover);
  }
  .item.on {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .ic {
    display: grid;
    color: var(--accent);
  }
  .ic.dead {
    color: var(--text-3);
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: 1px;
  }
  .name {
    font-weight: 600;
    font-size: 13px;
  }
  .st {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--text-3);
  }
  .st.bad {
    color: var(--danger);
  }
  .x {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 5px;
    color: var(--text-3);
    opacity: 0;
    transition: opacity 0.12s;
  }
  .item:hover .x,
  .item.on .x {
    opacity: 1;
  }
  .x:hover {
    background: var(--hover);
    color: var(--text);
  }
  /* El borde entre la lista y la terminal: el hueco de 12 px que deja la terminal a su
     izquierda. Una rayita aparece al pasar el mouse, como en el mosaico. */
  .gutter {
    position: absolute;
    top: 12px;
    bottom: 12px;
    width: 12px;
    z-index: 2;
    cursor: col-resize;
  }
  .gutter::after {
    content: "";
    position: absolute;
    left: 5px;
    width: 2px;
    top: calc(50% - 22px);
    height: 44px;
    border-radius: 2px;
    background: var(--accent);
    opacity: 0;
    transform: scaleY(0.6);
    transition:
      opacity 0.15s,
      transform 0.15s;
  }
  .gutter:hover::after,
  .resizing .gutter::after {
    opacity: 0.7;
    transform: none;
  }
  .panes {
    position: relative;
    min-width: 0;
    min-height: 0;
  }
  .member {
    position: absolute;
    inset: 0;
    visibility: hidden;
  }
  /* inherit y no visible: visible le gana al hidden de la pestaña que la contiene, y la
     terminal elegida quedaba flotando encima del vault o de otra pestaña. */
  .member.shown {
    visibility: inherit;
  }
  /* El estado de la conexion va sobre la tarjeta de la terminal (que tiene 12 px de margen). */
  .state {
    position: absolute;
    inset: 0 12px 12px 0;
    pointer-events: none;
  }
  .state :global(.conn) {
    pointer-events: auto;
    border-radius: var(--radius);
  }
  /* La terminal de adentro ya trae su margen de 12 px; a la izquierda lo da la lista. */
  .member :global(.pane) {
    padding-top: 0;
  }
</style>
