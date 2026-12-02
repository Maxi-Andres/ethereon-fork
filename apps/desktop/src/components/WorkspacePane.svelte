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
  import { flipMs, pop } from "../lib/motion";
  import { flip } from "svelte/animate";
  import { tick } from "svelte";

  let { tab, active }: { tab: TermTab; active: boolean } = $props();

  const members = $derived(tab.members ?? []);
  const status = (m: TermTab) => (m.connecting ? "Connecting" : m.alive ? "Connected" : "Disconnected");

  // Flechas arriba/abajo en la lista cambian de terminal; con Alt, la elegida sube o baja.
  function onKey(e: KeyboardEvent) {
    if (editing) return;
    const list = tab.members ?? [];
    const i = list.findIndex((m) => m.key === tab.activeMember);
    const j = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : -1;
    if (i < 0 || j < 0 || j >= list.length) return;
    e.preventDefault();
    if (e.altKey) {
      const [m] = list.splice(i, 1);
      list.splice(j, 0, m);
    } else tab.activeMember = list[j].key;
  }

  // ---- reordenar arrastrando, como las pestañas de arriba: la que se arrastra sigue al
  // mouse (sin salirse de la lista mas que media altura) y las otras se deslizan apenas su
  // centro pasa el de ellas (animate:flip). Cuenta con offsetTop (el lugar de cada una en la
  // lista, sin el corrimiento ni las animaciones).

  let listEl = $state<HTMLDivElement>()!;
  let dragKey = $state<number | null>(null);
  let dy = $state(0);
  let drag: { key: number; sy: number; grab: number; el: HTMLElement; pointer: number; started: boolean; lastY: number } | null = null;

  function itemDown(e: PointerEvent, key: number) {
    if (e.button !== 0 || editing || (e.target as HTMLElement).closest("button")) return;
    const el = e.currentTarget as HTMLElement;
    drag = { key, sy: e.clientY, grab: e.clientY - el.getBoundingClientRect().top, el, pointer: e.pointerId, started: false, lastY: e.clientY };
  }
  function follow(y: number) {
    if (!drag?.el.isConnected) return;
    const items = [...listEl.querySelectorAll<HTMLElement>(".item")];
    if (!items.length) return;
    const base = listEl.getBoundingClientRect().top - listEl.scrollTop;
    const h = drag.el.offsetHeight;
    const last = items[items.length - 1];
    const want = Math.min(last.offsetTop + last.offsetHeight - h / 2, Math.max(items[0].offsetTop - h / 2, y - base - drag.grab));
    dy = want - drag.el.offsetTop;
  }
  function itemMove(e: PointerEvent) {
    if (!drag) return;
    if (!drag.started) {
      if (Math.abs(e.clientY - drag.sy) < 5) return;
      drag.started = true;
      dragKey = drag.key;
      drag.el.setPointerCapture(drag.pointer);
    }
    drag.lastY = e.clientY;
    follow(e.clientY);
    const list = tab.members ?? [];
    const cy = drag.el.offsetTop + dy + drag.el.offsetHeight / 2;
    const others = [...listEl.querySelectorAll<HTMLElement>(".item")].filter((x) => x !== drag!.el);
    const to = others.filter((x) => x.offsetTop + x.offsetHeight / 2 < cy).length;
    const from = list.findIndex((m) => m.key === drag!.key);
    if (from < 0 || to === from) return;
    const [m] = list.splice(from, 1);
    list.splice(to, 0, m);
    // Cambio su lugar: recalcular el corrimiento para que no salte, y devolverle la captura
    // del mouse (al moverlo en el DOM el WebView se la saca).
    tick().then(() => {
      if (!drag?.started) return;
      try {
        drag.el.setPointerCapture(drag.pointer);
      } catch {}
      follow(drag.lastY);
    });
  }
  function itemUp() {
    if (!drag) return;
    drag = null;
    dragKey = null;
    dy = 0;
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

<svelte:window onpointermove={itemMove} onpointerup={itemUp} onpointercancel={itemUp} />

<div class="ws" class:resizing style="grid-template-columns: {listW}px minmax(0, 1fr)">
  <div class="list card" role="listbox" tabindex="0" aria-label={tab.title} onkeydown={onKey} bind:this={listEl}>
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
        class:dragging={dragKey === m.key}
        style:transform={dragKey === m.key && dy ? `translateY(${dy}px)` : undefined}
        animate:flip={{ duration: dragKey === m.key ? 0 : flipMs() }}
        role="option"
        aria-selected={m.key === tab.activeMember}
        tabindex="-1"
        onpointerdown={(e) => itemDown(e, m.key)}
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
    /* Para medir los renglones (offsetTop) desde la lista. */
    position: relative;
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
  /* Al soltarla vuelve a su lugar deslizandose. */
  .item {
    transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  /* La que se arrastra: encima de las otras y opaca (con la ventana translucida se mezclaba
     con la de abajo, como pasaba con las pestañas), sin animar: sigue al mouse. */
  .item.dragging {
    position: relative;
    z-index: 2;
    cursor: grabbing;
    transition: none;
    background:
      linear-gradient(color-mix(in srgb, var(--accent) 14%, transparent), color-mix(in srgb, var(--accent) 14%, transparent)),
      var(--float, var(--bg));
    box-shadow: var(--pop-shadow);
  }
  @media (prefers-reduced-motion: reduce) {
    .item {
      transition: none;
    }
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
