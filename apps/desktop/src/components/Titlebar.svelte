<script lang="ts">
  // Barra de arriba al estilo Termius: es la barra de titulo de la ventana (no hay marco
  // de Windows) y a la vez la tira de pestañas. Se arrastra desde cualquier hueco y doble
  // clic maximiza (data-tauri-drag-region).
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { ArrowDownToLine, Bell, Copy, FolderOpen, Inbox, Layers, Lock, LayoutGrid, Menu, Minus, Plus, Square, SquareTerminal, X } from "@lucide/svelte";
  import { moveTab, otherWindows, windowAtCursor } from "../lib/windows";
  import { invoke } from "@tauri-apps/api/core";
  import { api, type Host } from "../lib/api";
  import Logo from "./Logo.svelte";
  import { hostIcon, ICONS, iconOptions } from "../lib/icons";
  import { highlightOf } from "../lib/hostcolors.svelte";
  import { SCHEMES } from "../lib/termschemes";
  import { prefs, pretty } from "../lib/prefs.svelte";
  import Scramble from "./Scramble.svelte";
  import { onMount } from "svelte";
  import { app, attempt, closeMember, closeTab, goToTab, openApprovals, rememberVaultView, toggleSidebar } from "../lib/state.svelte";
  import { flipMs, pop } from "../lib/motion";
  import { flip } from "svelte/animate";
  import { tick } from "svelte";
  import { canGroup, drop, groupInto, mergeInto, newGroup, popMember, splittable, tileAt, ungroup } from "../lib/tiles.svelte";
  import { dbg, sw } from "../lib/debug.svelte";

  let { locked = false }: { locked?: boolean } = $props();

  const win = getCurrentWindow();
  let maximized = $state(false);

  onMount(() => {
    const sync = async () => (maximized = await win.isMaximized());
    sync();
    const un = win.onResized(sync);
    return () => un.then((f) => f());
  });

  const onTerm = $derived(app.view === "terminal");
  /** Ventana de terminales sacada de la principal: sin Vault ni "New tab". */
  const detached = app.detached;

  // ---- arrastrar pestañas: reordenar, o soltar fuera de la ventana para abrirla aparte

  // En la fila se reordena como en Chrome (ver reorder). Bajarla a las terminales la suma a la
  // pestaña que se ve, al costado del panel que se marca (mosaico). Al soltar sin sumarla a
  // nada, vuelve la que se veia al empezar. Para juntarlas en un grupo: clic derecho → "Add to
  // group" (arrastrando una encima de otra no se sentia bien).
  let td: {
    key: number;
    sx: number;
    sy: number;
    started: boolean;
    out: boolean;
    /** Lo que se veia al empezar a arrastrar. */
    orig: { view: typeof app.view; active: number };
    /** La pestaña en la barra, y de donde se la agarro (para que vaya bajo el mouse). */
    el: HTMLElement;
    grab: number;
    pointer: number;
  } | null = null;
  let tabsEl = $state<HTMLDivElement>()!;
  /** Cuanto se corre la que se arrastra de su lugar en la fila: va bajo el mouse. */
  let dx = $state(0);
  /** El mouse salio de la barra (hacia las terminales o fuera de la ventana): la pestaña
   *  vuelve a su lugar y la sigue un rotulo. */
  let away = $state(false);
  let lastX = 0;
  /** La pestaña que acaba de recibir a otra ("Add to group"): hace un pulso corto, para que se
   *  note a donde fue. */
  let merged = $state<number | null>(null);
  async function joinTabs(from: number, to: number) {
    await groupInto(from, to);
    merged = to;
    setTimeout(() => merged === to && (merged = null), 650);
  }

  /** Pone la que se arrastra bajo el mouse, como en Chrome. Puede salirse de la fila hasta la
   *  mitad de su ancho: asi su centro siempre llega a pasar el de la primera o la ultima (con
   *  dos pestañas, una ancha no alcanzaba a pasar a una angosta y no se cambiaban). Cuenta con
   *  offsetLeft (la posicion en la fila, sin el corrimiento ni las animaciones). */
  function follow(x: number) {
    if (!td?.started || !td.el.isConnected) return;
    const row = [...tabsEl.querySelectorAll<HTMLElement>(".tab[data-key]")];
    if (!row.length) return;
    const base = tabsEl.getBoundingClientRect().left - tabsEl.scrollLeft;
    const last = row[row.length - 1];
    const over = td.el.offsetWidth / 2;
    const want = Math.min(last.offsetLeft + last.offsetWidth - td.el.offsetWidth + over, Math.max(row[0].offsetLeft - over, x - base - td.grab));
    dx = want - td.el.offsetLeft;
  }
  /** La otra ventana a la que se le esta mandando donde esta el cursor (para que muestre su
   *  pestaña de abajo). */
  let hoverWin: string | null = null;
  function hoverWindow(label: string | null) {
    if (hoverWin && hoverWin !== label) invoke("drag_hover", { label: hoverWin, leave: true }).catch(() => {});
    hoverWin = label;
    if (label) invoke("drag_hover", { label, leave: false }).catch(() => {});
  }
  let dragKey = $state<number | null>(null);
  // Con muchas pestañas se achican y muestran menos (ver .slim). Se decide con el lugar
  // que le toca a cada una (lo que hay para pestañas / cuantas), igual para todas: con el
  // ancho de cada una, la que se achicaba perdia contenido y no volvia a crecer.
  let tabsW = $state(0);
  let dragW = $state(0);
  let vaultW = $state(0);
  let newW = $state(0);
  const fixedW = $derived(vaultW + newW);
  const SLIM = 120;
  const share = $derived.by(() => {
    const open = app.terms.filter((t) => !t.collapsed).length;
    const folded = app.terms.length - open;
    const room = tabsW + dragW - fixedW - folded * 42 - (app.terms.length + 2) * 6;
    return open ? room / open : Infinity;
  });
  // Si no entran ni angostas, no se achican mas: la fila se desplaza de costado (como en VS
  // Code), con la rueda, la barrita de abajo o arrastrando una pestaña hasta el borde.
  const crowd = $derived(share < SLIM ? "slim" : "");
  /** Hay mas pestañas de las que se ven: la fila no sirve para arrastrar la ventana (si no,
   *  agarrar la barrita para desplazarla movia la ventana). */
  let scrollable = $state(false);
  function measure() {
    if (tabsEl) scrollable = tabsEl.scrollWidth > tabsEl.clientWidth + 1;
  }
  $effect(() => {
    void app.terms.length;
    void tabsW;
    void crowd;
    tick().then(measure);
  });
  onMount(() => {
    // La rueda (vertical) desplaza la fila. No pasiva: si no, no se puede frenar el scroll.
    const wheel = (e: WheelEvent) => {
      if (!scrollable || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      tabsEl.scrollLeft += e.deltaY;
    };
    tabsEl.addEventListener("wheel", wheel, { passive: false });
    return () => tabsEl.removeEventListener("wheel", wheel);
  });
  // La pestaña que se ve queda a la vista (no mientras se arrastra: ahi manda el mouse).
  $effect(() => {
    const k = app.activeTerm;
    if (app.view !== "terminal" || dragKey != null) return;
    tick().then(() => tabsEl?.querySelector(`.tab[data-key="${k}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  });

  /** Arrastrando cerca de un borde de la fila, la desplaza (mas rapido cuanto mas cerca). */
  let scrollV = 0;
  let scrollRaf = 0;
  function autoScroll(x: number) {
    const r = tabsEl.getBoundingClientRect();
    const zone = 48;
    scrollV = !scrollable ? 0 : x < r.left + zone ? -Math.ceil((r.left + zone - x) / 4) : x > r.right - zone ? Math.ceil((x - r.right + zone) / 4) : 0;
    if (scrollV && !scrollRaf) scrollRaf = requestAnimationFrame(scrollStep);
  }
  function scrollStep() {
    scrollRaf = 0;
    if (!td?.started || !scrollV) return;
    const before = tabsEl.scrollLeft;
    tabsEl.scrollLeft += scrollV;
    if (tabsEl.scrollLeft !== before) follow(lastX);
    scrollRaf = requestAnimationFrame(scrollStep);
  }
  let dragOut = $state(false);
  /** Otra ventana de Ethereon bajo el cursor: soltar ahi pasa la pestaña a esa ventana. */
  let dropOn = $state<{ label: string; name: string } | null>(null);
  let lastAsk = 0;
  let suppressClick = false;

  function tabDown(e: PointerEvent, key: number) {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".x")) return;
    const el = e.currentTarget as HTMLElement;
    const grab = e.clientX - el.getBoundingClientRect().left;
    td = { key, sx: e.clientX, sy: e.clientY, started: false, out: false, orig: { view: app.view, active: app.activeTerm }, el, grab, pointer: e.pointerId };
    dbg("pestaña: apretar", { key, view: app.view, active: app.activeTerm, foco: document.activeElement?.className }, true);
    // Que la pestaña no le saque el foco a la terminal.
    if (!sw.focus) e.preventDefault();
    // Con captura siguen llegando los movimientos aunque el mouse salga de la ventana.
    if (sw.capture) el.setPointerCapture(e.pointerId);
  }

  function tabMove(e: PointerEvent) {
    if (!td) return;
    if (!td.started && Math.hypot(e.clientX - td.sx, e.clientY - td.sy) > 6) {
      td.started = true;
      dragKey = td.key;
      if (!sw.capture) td.el.setPointerCapture(e.pointerId);
      dbg("pestaña: empieza arrastre", { key: td.key }, true);
    }
    if (!td.started) return;
    const inside = e.clientY >= -16 && e.clientX >= -16 && e.clientX <= innerWidth + 16 && e.clientY <= innerHeight + 16;
    const barBottom = tabsEl.closest(".bar")?.getBoundingClientRect().bottom ?? 46;
    lastX = e.clientX;
    away = !inside || e.clientY > barBottom + 8;
    drop.ghost = away && inside ? { x: e.clientX, y: e.clientY, text: app.terms.find((t) => t.key === td!.key)?.title ?? "" } : null;
    if (away) dx = 0;
    else follow(e.clientX);
    const dragged = app.terms.find((t) => t.key === td!.key);
    if (inside && e.clientY > barBottom + 8 && dragged && splittable(dragged) && app.terms.length > 1) {
      const hit = tileAt(e.clientX, e.clientY);
      drop.hint = hit && hit.tab !== td.key ? hit : null;
      if (drop.hint) {
        td.out = false;
        dragOut = false;
        dropOn = null;
        hoverWindow(null);
        return;
      }
    } else {
      drop.hint = null;
    }
    td.out = e.clientY < -16 || e.clientY > 110 || e.clientX < -16 || e.clientX > innerWidth + 16;
    dragOut = td.out;
    if (td.out) {
      // Cada tanto: ¿esta encima de otra ventana de Ethereon?
      const now = Date.now();
      if (now - lastAsk > 120) {
        lastAsk = now;
        windowAtCursor().then((w) => {
          if (!td) return;
          dropOn = w;
          hoverWindow(w?.label ?? null);
        });
      }
      return;
    }
    dropOn = null;
    hoverWindow(null);
    if (e.clientY > barBottom + 8) return;
    autoScroll(e.clientX);
    reorder();
  }

  /** Como en Chrome: el lugar de la que se arrastra es despues de todas las otras cuyo centro
   *  quedo a la izquierda del suyo. Las otras se deslizan apenas su centro pasa (animate:flip),
   *  aunque se mueva rapido y pase varias de una. Cuenta con la posicion de cada una en la
   *  fila (offsetLeft), no con donde se ven mientras se deslizan. Despues del cambio su centro
   *  queda sobre su propio lugar, asi que no se vuelven a cambiar solas. */
  function reorder() {
    if (!td?.started || away) return;
    const others = [...tabsEl.querySelectorAll<HTMLElement>(".tab[data-key]")].filter((el) => el !== td!.el);
    const cx = td.el.offsetLeft + dx + td.el.offsetWidth / 2;
    const to = others.filter((el) => el.offsetLeft + el.offsetWidth / 2 < cx).length;
    const from = app.terms.findIndex((t) => t.key === td!.key);
    if (from < 0 || to === from) return;
    const [t] = app.terms.splice(from, 1);
    app.terms.splice(to, 0, t);
    // Cambio su lugar en la fila: recalcular el corrimiento para que no salte. Al moverla en
    // el DOM el WebView le saca la captura del mouse: se la vuelve a dar, si no lo que pasa
    // fuera de la ventana se pierde.
    tick().then(() => {
      if (!td?.started) return;
      try {
        td.el.setPointerCapture(td.pointer);
      } catch {}
      follow(lastX);
    });
  }


  async function tabUp(e: PointerEvent) {
    // Escucha en toda la ventana: un clic en cualquier lado no tiene que tocar `drop` (lo usan
    // tambien el arrastre de paneles y mover con el teclado).
    if (!td) return;
    const d = td;
    drop.tabOver = null;
    // La otra ventana que mostraba su pestaña: si no se suelta ahi, vuelve a lo que tenia.
    const hw = hoverWin;
    hoverWin = null;
    const leave = () => hw && invoke("drag_hover", { label: hw, leave: true }).catch(() => {});
    if (!d?.started || !d.out) leave();
    td = null;
    dragKey = null;
    dragOut = false;
    dropOn = null;
    dx = 0;
    away = false;
    drop.ghost = null;
    const hint = drop.hint;
    drop.hint = null;
    dbg("pestaña: soltar", { key: d?.key, started: d?.started, out: d?.out, hint, orig: d?.orig, view: app.view, active: app.activeTerm }, true);
    if (!d?.started) return;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (hint) return mergeInto(d.key, hint.tab, hint.leaf, hint.side);
    if (!d.out) {
      // No se sumo a ninguna: vuelve lo que se veia al empezar.
      if (app.terms.some((t) => t.key === d.orig.active)) app.activeTerm = d.orig.active;
      app.view = d.orig.view;
      return;
    }
    // Soltada sobre otra ventana de Ethereon: se pasa a esa. Si no, ventana nueva ahi.
    const target = await windowAtCursor();
    if (hw && hw !== target?.label) leave();
    if (target) await moveTab(d.key, target.label);
    else await moveTab(d.key, "new", { x: e.screenX, y: e.screenY });
  }

  // ---- clic derecho en una pestaña

  /** `member`: el menu es de una terminal de la lista de un grupo (clic derecho ahi, ver
   *  WorkspacePane), no de la pestaña entera. Entonces va donde se hizo el clic (`y`). */
  let menu = $state<{ x: number; y?: number; key: number; member?: number; wins: { label: string; name: string }[] } | null>(null);
  /** Dentro del menu: la lista de colores o de iconos del host. */
  let sub = $state<null | "colors" | "icon" | "group">(null);
  async function tabMenu(e: MouseEvent, key: number) {
    e.preventDefault();
    const wins = await otherWindows();
    sub = null;
    menu = { x: Math.min(e.clientX, innerWidth - 300), key, wins };
  }
  onMount(() => {
    const onMember = async (e: Event) => {
      const d = (e as CustomEvent<{ tab: number; member: number; x: number; y: number }>).detail;
      const wins = await otherWindows();
      sub = null;
      menu = { x: Math.min(d.x, innerWidth - 300), y: Math.min(d.y, innerHeight - 200), key: d.tab, member: d.member, wins };
    };
    window.addEventListener("ethereon:member-menu", onMember);
    return () => window.removeEventListener("ethereon:member-menu", onMember);
  });
  /** La terminal del grupo de la que es el menu, si es de una. */
  const menuMember = $derived(menu?.member != null ? app.terms.find((t) => t.key === menu!.key)?.members?.find((m) => m.key === menu!.member) : undefined);
  /** Mueve la terminal del grupo a su propia pestaña y la manda a otra ventana. */
  async function memberTo(target: "new" | string) {
    const t = menuTab;
    const m = menuMember;
    menu = null;
    if (!t || !m) return;
    const k = await popMember(t, m.key);
    if (k != null) await moveTab(k, target);
  }

  // ---- personalizar el host de la pestaña (colores, icono) sin abrir el formulario
  const menuHost = $derived.by((): Host | undefined => {
    const t = menuMember ?? (menu ? app.terms.find((x) => x.key === menu!.key) : undefined);
    if (!t || t.local || t.layout || t.members || t.approvals) return undefined;
    return app.snap?.hosts.find((h) => h.name === t.host);
  });
  async function customize(patch: Partial<Host>) {
    const h = menuHost;
    if (!h) return;
    await attempt(() => api.hostSave({ ...$state.snapshot(h), ...patch } as Host, h.name));
  }
  const swatch = (id: string | null | undefined) => {
    const x = SCHEMES.find((s) => s.id === id);
    return x ? `--s-bg:${x.bg};--s-fg:${x.fg};--s-a:${x.ansi[2]};--s-b:${x.ansi[4]}` : "";
  };
  function editHost() {
    const h = menuHost;
    menu = null;
    if (!h) return;
    rememberVaultView("hosts");
    app.pendingEdit = h.name;
    app.view = "hosts";
  }
  /** Cierra el menu y hace `f` con la pestaña de ese menu (despues de cerrarlo ya no esta). */
  function act(f: (key: number) => unknown) {
    const key = menu?.key;
    menu = null;
    if (key != null) f(key);
  }
  const menuTab = $derived(menu ? app.terms.find((t) => t.key === menu!.key) : undefined);
  /** De que terminal es el resaltado del menu: la del grupo o la pestaña. */
  const hlTab = $derived(menuMember ?? menuTab);
  /** El menu es de una pestaña de grupo entera (no de una de sus terminales). */
  const menuGroup = $derived(!menuMember && menuTab?.members && !menuTab.layout ? menuTab : undefined);
  /** "Add to group": los grupos abiertos a los que se puede sumar esta pestaña, y si puede
   *  empezar uno nuevo (una terminal sola; un mosaico se suma a uno que ya existe). */
  const groupTargets = $derived(menuTab && !menuMember ? app.terms.filter((g) => g !== menuTab && g.members && !g.layout && canGroup(menuTab!, g)) : []);
  const canNewGroup = $derived(!!menuTab && !menuMember && !menuTab.members && !menuTab.sftp && !menuTab.approvals);
  function toggle(field: "locked" | "collapsed") {
    const t = menuTab;
    menu = null;
    if (t) t[field] = !t[field];
  }
</script>

<!-- El arrastre de pestañas se sigue en la ventana: la pestaña puede perder la captura del
     mouse al cambiar de lugar, y el soltar no se tiene que perder. -->
<svelte:window
  onpointermove={tabMove}
  onpointerup={tabUp}
  onpointercancel={tabUp}
  onpointerdown={(e) => menu && !(e.target as HTMLElement).closest(".tabmenu") && (menu = null)}
  onkeydown={(e) => menu && e.key === "Escape" && (menu = null)}
/>

<header class="bar" data-tauri-drag-region>
  {#if locked}
    <div class="brand" data-tauri-drag-region>
      <img src="/icon.svg" alt="" width="18" height="18" data-tauri-drag-region />
      <span data-tauri-drag-region>Ethereon</span>
    </div>
  {:else}
    {#if detached}
      <img class="mark" src="/icon.svg" alt="" width="18" height="18" data-tauri-drag-region />
    {:else}
      <button class="ham" title="Sidebar (Ctrl B)" onclick={toggleSidebar}><Menu size={17} /></button>
    {/if}

    <div class="tabs" class:crowded={crowd !== ""} data-tauri-drag-region={scrollable ? "false" : ""} bind:this={tabsEl} bind:clientWidth={tabsW} onscroll={() => td?.started && follow(lastX)}>
      {#if !detached}
        <button class="tab vault" bind:offsetWidth={vaultW} class:on={!onTerm} title="Vault (Ctrl 1)" onclick={() => goToTab(0)}>
          <img src="/icon.svg" alt="" width="16" height="16" />
          <span>Vault</span>
        </button>
      {/if}
      {#each app.terms as t, i (t.key)}
        <div
          in:pop={{ start: 0.85 }}
          animate:flip={{ duration: dragKey === t.key ? 0 : flipMs() }}
          class="tab"
          style:transform={dragKey === t.key && dx ? `translateX(${dx}px)` : undefined}
          class:on={onTerm && app.activeTerm === t.key}
          class:dragging={dragKey === t.key}
          class:away={dragKey === t.key && away}
          class:out={dragKey === t.key && dragOut}
          class:collapsed={t.collapsed}
          class:slim={!t.collapsed && crowd === "slim"}
          class:dropover={drop.tabOver === t.key}
          class:merged={merged === t.key}
          class:grouptab={!!t.members && !t.layout}
          data-key={t.key}
          role="button"
          tabindex="0"
          aria-label={t.title}
          title={`${t.title} · Ctrl ${detached ? i + 1 : i + 2}`}
          onpointerdown={(e) => tabDown(e, t.key)}
          oncontextmenu={(e) => tabMenu(e, t.key)}
          onclick={() => (dbg("pestaña: clic", { key: t.key, ignorado: suppressClick }, true), !suppressClick && goToTab(i + 1))}
          onkeydown={(e) => e.key === "Enter" && goToTab(i + 1)}
          onauxclick={(e) => e.button === 1 && closeTab(t.key)}
        >
          <span class="dot" class:dead={!t.alive}>
            {#if t.layout}<LayoutGrid size={14} />{:else if t.members}<Layers size={14} />{:else if t.sftp}<FolderOpen size={14} />{:else if t.approvals}<Inbox size={14} />{:else if t.local}<Logo id={prefs.term.shellIcons[t.local] ?? "terminal"} size={14} />{:else}<Logo id={hostIcon(app.snap?.hosts.find((h) => h.name === t.host))} size={14} />{/if}
          </span>
          {#if !t.collapsed}
            <span class="label ellipsis"><Scramble text={t.title} /></span>
            {#if t.members}<span class="n">· {t.members.length}</span>{:else if t.approvals && app.approvals.length}<span class="n">· {app.approvals.length}</span>{/if}
          {/if}
          {#if t.locked}
            <span class="lock" title="Locked"><Lock size={t.collapsed ? 10 : 11} /></span>
          {:else if !t.collapsed}
            <button class="x" aria-label="Close tab" title="Close (Ctrl W)" onclick={(e) => (e.stopPropagation(), closeTab(t.key))}>
              <X size={12} />
            </button>
          {/if}
        </div>
      {/each}
      {#if !detached}
        <button class="tab new" bind:offsetWidth={newW} title="New tab (Ctrl T)" onclick={() => (app.quickOpen = true)}>
          <Plus size={15} /><span>New tab</span>
        </button>
      {/if}
    </div>
    {#if dragKey && drop.hint}
      <span class="out-hint">Release to put it {drop.hint.side === "left" || drop.hint.side === "right" ? `to the ${drop.hint.side}` : drop.hint.side === "top" ? "above" : "below"}</span>
    {:else if dragOut}
      <span class="out-hint">{dropOn ? `Release to move it to ${dropOn.name}` : "Release to open it in a new window"}</span>
    {/if}
  {/if}

  <div class="drag" data-tauri-drag-region bind:clientWidth={dragW}></div>

  {#if drop.ghost}
    <div class="ghost" style="left:{drop.ghost.x + 14}px;top:{drop.ghost.y + 10}px">{drop.ghost.text}</div>
  {/if}

  {#if menu}
    <div class="tabmenu card" style="left: {menu.x}px{menu.y != null ? `; top: ${menu.y}px` : ''}" role="menu">
      {#if menuMember}
        {@const solo = (menuTab?.members?.length ?? 0) < 2}
        <button role="menuitem" disabled={solo} onclick={() => {
          const t = menuTab;
          const k = menuMember?.key;
          menu = null;
          if (t && k != null) popMember(t, k);
        }}>Open in its own tab</button>
        <button role="menuitem" disabled={solo} onclick={() => memberTo("new")}>Move to new window</button>
        {#each menu.wins as w (w.label)}
          <button role="menuitem" disabled={solo} onclick={() => memberTo(w.label)}>Move to {w.name}</button>
        {/each}
      {:else}
        <button role="menuitem" onclick={() => act((k) => moveTab(k, "new"))}>Move to new window</button>
        {#each menu.wins as w (w.label)}
          <button role="menuitem" onclick={() => act((k) => moveTab(k, w.label))}>Move to {w.name}</button>
        {/each}
        {#if menuGroup}
          <button role="menuitem" onclick={() => {
            const g = menuGroup;
            menu = null;
            if (g) ungroup(g);
          }} title="Each terminal goes back to its own tab">Ungroup</button>
        {/if}
        {#if menuTab && (canNewGroup || groupTargets.length)}
          <button role="menuitem" class="sub" class:open={sub === "group"} onclick={() => (sub = sub === "group" ? null : "group")}>
            <span class="ico"><Layers size={14} /></span>
            Add to group
          </button>
          {#if sub === "group"}
            <div class="pick groups" transition:pop>
              {#if canNewGroup}
                <button onclick={() => act((k) => newGroup(k))}><Plus size={13} />New group</button>
              {/if}
              {#each groupTargets as g (g.key)}
                <button onclick={() => act((k) => joinTabs(k, g.key))}>
                  <Layers size={13} /><span class="ellipsis">{g.title}</span><span class="hint">{g.members?.length}</span>
                </button>
              {/each}
            </div>
          {/if}
        {/if}
        <hr />
        <button role="menuitem" onclick={() => toggle("locked")}>{menuTab?.locked ? "Unlock tab" : "Lock tab (can't be closed)"}</button>
        <button role="menuitem" onclick={() => toggle("collapsed")}>{menuTab?.collapsed ? "Expand tab" : "Collapse to icon"}</button>
      {/if}
      {#if hlTab && !hlTab.sftp && !hlTab.approvals && !hlTab.layout && !hlTab.members}
        {@const hlOn = highlightOf(hlTab)}
        {#if menuMember}<hr />{/if}
        <button
          role="menuitem"
          onclick={() => {
            const t = hlTab;
            menu = null;
            if (t) t.highlight = !highlightOf(t);
          }}>{hlOn ? "Turn off syntax highlighting" : "Turn on syntax highlighting"}</button
        >
      {/if}
      {#if menuGroup}
        <!-- Para todas las terminales de este grupo, sin tocar sus hosts: afuera del grupo
             cada una vuelve a lo suyo. -->
        {@const hlOn = menuGroup.highlight ?? prefs.term.syntax}
        <hr />
        <div class="mlabel">Customize group {menuGroup.title}</div>
        <button
          role="menuitem"
          onclick={() => {
            const g = menuGroup;
            menu = null;
            if (!g) return;
            g.highlight = !(g.highlight ?? prefs.term.syntax);
            // Lo que se cambio en cada terminal deja de valer: manda el grupo.
            for (const m of g.members ?? []) m.highlight = undefined;
          }}>{hlOn ? "Turn off syntax highlighting" : "Turn on syntax highlighting"}</button
        >
        <button role="menuitem" class="sub" class:open={sub === "colors"} onclick={() => (sub = sub === "colors" ? null : "colors")}>
          <span class="swatch" class:general={!menuGroup.scheme} style={swatch(menuGroup.scheme)}><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>
          Terminal colors
          <span class="hint">{menuGroup.scheme === undefined ? "Each host's" : (SCHEMES.find((s) => s.id === menuGroup?.scheme)?.name ?? "Settings")}</span>
        </button>
        {#if sub === "colors"}
          <div class="pick colors" transition:pop>
            <button class:on={menuGroup.scheme === undefined} onclick={() => menuGroup && (menuGroup.scheme = undefined)}>
              <span class="swatch general"><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>Each host's own
            </button>
            <button class:on={menuGroup.scheme === null} onclick={() => menuGroup && (menuGroup.scheme = null)}>
              <span class="swatch general"><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>Same as Settings
            </button>
            {#each SCHEMES as s (s.id)}
              <button class:on={menuGroup.scheme === s.id} onclick={() => menuGroup && (menuGroup.scheme = s.id)}>
                <span class="swatch" style={swatch(s.id)}><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>{s.name}
              </button>
            {/each}
          </div>
        {/if}
      {/if}
      {#if menuHost?.transport === "serial"}
        <hr />
        <button role="menuitem" class="sub" onclick={() => {
          const k = menuMember?.key ?? menu?.key;
          menu = null;
          if (k != null) window.dispatchEvent(new CustomEvent("ethereon:break", { detail: k }));
        }}>
          Send Break <span class="hint">{pretty(prefs.binds.termBreak)}</span>
        </button>
      {/if}
      {#if menuHost}
        <hr />
        <div class="mlabel">Customize {menuHost.name}</div>
        <button role="menuitem" class="sub" class:open={sub === "colors"} onclick={() => (sub = sub === "colors" ? null : "colors")}>
          <span class="swatch" class:general={!menuHost.term_scheme} style={swatch(menuHost.term_scheme)}><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>
          Terminal colors
          <span class="hint">{SCHEMES.find((s) => s.id === menuHost?.term_scheme)?.name ?? "Settings"}</span>
        </button>
        {#if sub === "colors"}
          <div class="pick colors" transition:pop>
            <button class:on={!menuHost.term_scheme} onclick={() => customize({ term_scheme: null })}>
              <span class="swatch general"><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>Same as Settings
            </button>
            {#each SCHEMES as s (s.id)}
              <button class:on={menuHost.term_scheme === s.id} onclick={() => customize({ term_scheme: s.id })}>
                <span class="swatch" style={swatch(s.id)}><i class="f"></i><span><i class="a"></i><i class="b"></i></span></span>{s.name}
              </button>
            {/each}
          </div>
        {/if}
        <button role="menuitem" class="sub" class:open={sub === "icon"} onclick={() => (sub = sub === "icon" ? null : "icon")}>
          <span class="ico"><Logo id={hostIcon(menuHost)} size={14} /></span>
          Icon
          <span class="hint">{menuHost.icon && ICONS[menuHost.icon] ? ICONS[menuHost.icon].label : "Automatic"}</span>
        </button>
        {#if sub === "icon"}
          <div class="pick icons" transition:pop>
            <button class="auto" class:on={!menuHost.icon} title="Automatic" onclick={() => customize({ icon: null })}>Auto</button>
            {#each iconOptions() as o (o.value)}
              <button class:on={menuHost.icon === o.value} title={o.label} aria-label={o.label} onclick={() => customize({ icon: o.value })}>
                <Logo id={o.value} size={16} />
              </button>
            {/each}
          </div>
        {/if}
        <button role="menuitem" onclick={editHost}>Edit host…</button>
      {/if}
      <hr />
      {#if menuMember}
        <button role="menuitem" onclick={() => {
          const t = menuTab;
          const k = menuMember?.key;
          menu = null;
          if (t && k != null) closeMember(t, k);
        }}>Close terminal</button>
      {:else}
        <button role="menuitem" disabled={menuTab?.locked} onclick={() => act(closeTab)}>Close tab</button>
      {/if}
    </div>
  {/if}

  {#if !detached && app.update?.status === "ready"}
    <button
      class="update"
      title="Ethereon {app.update.version}: restarts and locks the vault. Installs by itself when nobody is using it."
      onclick={() => api.updateNow()}
    >
      <ArrowDownToLine size={13} /> Update
    </button>
  {/if}
  {#if !locked && app.approvals.length}
    <!-- En la principal lleva a la vista Approvals; en una ventana aparte, a la pestaña de
         aprobaciones de esa ventana (la abre si no tiene). -->
    <button class="pending" onclick={() => (detached ? openApprovals() : (goToTab(0), (app.view = "approvals")))} title="Commands waiting for approval">
      <Bell size={13} /> {app.approvals.length}
    </button>
  {/if}
  <div class="controls">
    <button class="win" title="Minimize" onclick={() => win.minimize()}><Minus size={15} /></button>
    <button class="win" title={maximized ? "Restore" : "Maximize"} onclick={() => win.toggleMaximize()}>
      {#if maximized}<Copy size={12} />{:else}<Square size={12} />{/if}
    </button>
    <button class="win close" title="Close to tray" onclick={() => win.close()}><X size={16} /></button>
  </div>
</header>

<style>
  .bar {
    height: 46px;
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 6px;
    background: var(--titlebar-bg, color-mix(in srgb, var(--bg) 82%, #000));
    border-bottom: var(--border) solid var(--line);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 10px;
    font-weight: 700;
    font-size: 13.5px;
  }
  .ham {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: var(--radius-sm);
    color: var(--text-2);
  }
  .ham:hover {
    background: var(--hover);
    color: var(--text);
  }
  .tabs {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    /* Con muchas pestañas se desplaza de costado. La barrita (3 px) siempre ocupa su lugar,
       asi las pestañas no saltan cuando aparece; solo se ve al pasar el mouse. */
    overflow-x: scroll;
    overflow-y: hidden;
    scrollbar-width: thin;
    scrollbar-color: transparent transparent;
    /* Para medir las pestañas en la fila (offsetLeft) y que no se corte la sombra de la que
       se arrastra. */
    position: relative;
    padding: 7px 0 4px;
  }
  .tabs::-webkit-scrollbar {
    height: 3px;
  }
  .tabs::-webkit-scrollbar-track {
    background: transparent;
  }
  .tabs::-webkit-scrollbar-thumb {
    border-radius: 2px;
    background: transparent;
  }
  .tabs:hover::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--text-3) 60%, transparent);
  }
  .tab {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 10px 0 12px;
    border-radius: var(--radius-sm);
    background: var(--panel);
    border: var(--border) solid transparent;
    color: var(--text-2);
    font-weight: 560;
    font-size: 13px;
    white-space: nowrap;
    cursor: pointer;
    min-width: 0;
    max-width: 240px;
    transition:
      background 0.12s,
      color 0.12s,
      opacity 0.15s,
      transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  /* La que se arrastra va levantada, sobre las otras, y pegada al mouse (sin transicion). */
  /* Con la ventana translucida --panel-2 deja ver lo de atras: encima de otra pestaña se
     mezclaban los textos. Se pinta sobre --float (casi opaco, el de los menus). Con .bar
     .tabs adelante para ganarle a .tab.on y a los de cada tema, que vienen despues: la que
     se arrastra casi siempre es la activa, y si no, seguia translucida. */
  .bar .tabs .tab.dragging {
    background:
      linear-gradient(var(--panel-2), var(--panel-2)),
      var(--float, var(--bg));
  }
  .tab.dragging {
    z-index: 3;
    cursor: grabbing;
    color: var(--text);
    border-color: var(--line-strong);
    box-shadow: var(--pop-shadow);
  }
  .tab.dragging:not(.away) {
    transition:
      background 0.12s,
      color 0.12s;
  }
  /* El mouse se fue de la barra: vuelve a su lugar, tenue, y la sigue el rotulo. */
  .tab.away {
    opacity: 0.45;
    box-shadow: none;
  }
  .ghost {
    position: fixed;
    z-index: 50;
    max-width: 420px;
    padding: 4px 10px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: var(--panel-2);
    color: var(--text);
    font: 600 11.5px var(--mono);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
    box-shadow: var(--pop-shadow);
    animation: lift 0.14s ease-out;
  }
  @keyframes lift {
    from {
      opacity: 0;
      transform: scale(0.92);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tab,
    .ghost {
      transition: none;
      animation: none;
    }
  }
  .tab.out {
    opacity: 0.35;
    outline: 1px dashed var(--accent);
  }
  /* La pestaña sobre la que se esta arrastrando otra: si el cursor se queda, se muestra. */
  .tab.dropover {
    border-color: var(--accent);
    color: var(--text);
  }
  /* Pestaña de grupo: una segunda tarjeta asoma detras, abajo a la derecha, como una pila,
     para distinguirla de una terminal sola. Es una sombra (el relleno y el borde), asi queda
     siempre detras y nunca encima del texto. */
  .tab.grouptab {
    --stack:
      3px 3px 0 -1px color-mix(in srgb, var(--text) 5%, var(--float, var(--panel))),
      3px 3px 0 0 var(--line-strong);
    box-shadow: var(--stack);
  }
  .tab.grouptab.on {
    --stack:
      3px 3px 0 -1px color-mix(in srgb, var(--text) 8%, var(--float, var(--panel-2))),
      3px 3px 0 0 color-mix(in srgb, var(--accent) 55%, var(--line-strong));
  }
  .tab.grouptab.dragging {
    box-shadow:
      var(--stack),
      var(--pop-shadow);
  }
  /* "Add to group": el grupo que la recibio hace un pulso. */
  .tab.merged {
    animation: merge-pop 0.6s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes merge-pop {
    0% {
      transform: scale(1.08);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 55%, transparent);
      border-color: var(--accent);
    }
    100% {
      transform: none;
      box-shadow: 0 0 0 10px transparent;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tab.merged {
      animation: none;
    }
  }
  /* El contador va aparte del título para que los "…" no se lo coman. */
  .tab .n {
    color: var(--text-3);
    font-weight: 500;
    flex: none;
    margin-left: -4px;
  }
  .mark {
    margin: 0 6px 0 8px;
  }
  .out-hint {
    font-size: 12px;
    color: var(--accent);
    white-space: nowrap;
    padding: 0 8px;
  }
  .tabmenu {
    position: fixed;
    top: 44px;
    z-index: 95;
    min-width: 220px;
    padding: 5px;
    display: flex;
    flex-direction: column;
    background: var(--float, var(--sidebar));
    box-shadow: var(--pop-shadow);
  }
  .tabmenu button {
    text-align: left;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    font-size: 13px;
  }
  .tabmenu button:hover:not(:disabled) {
    background: var(--hover);
  }
  .tabmenu button:disabled {
    color: var(--text-3);
    cursor: default;
  }
  .tabmenu {
    max-height: calc(100vh - 60px);
    overflow-y: auto;
    width: 280px;
  }
  .mlabel {
    padding: 6px 10px 2px;
    font-size: 11px;
    font-weight: 650;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-3);
  }
  .tabmenu button.sub {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .tabmenu button.sub .hint {
    margin-left: auto;
    font-size: 11.5px;
    color: var(--text-3);
  }
  .tabmenu button.sub.open {
    background: var(--hover);
  }
  .ico {
    display: inline-grid;
    place-items: center;
    width: 22px;
  }
  .pick {
    margin: 2px 4px 6px;
    padding: 4px;
    border-radius: var(--radius-sm);
    background: var(--panel-2);
  }
  .pick.colors {
    display: flex;
    flex-direction: column;
    max-height: 240px;
    overflow-y: auto;
  }
  .pick.groups {
    display: flex;
    flex-direction: column;
    max-height: 240px;
    overflow-y: auto;
  }
  .pick.groups button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    font-size: 12.5px;
    min-width: 0;
  }
  .pick.groups .hint {
    margin-left: auto;
  }
  .pick.colors button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    font-size: 12.5px;
  }
  .pick.icons {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
    max-height: 200px;
    overflow-y: auto;
  }
  .pick.icons button {
    display: grid;
    place-items: center;
    height: 32px;
    padding: 0;
  }
  .pick.icons button.auto {
    font-size: 10.5px;
    font-weight: 650;
    color: var(--text-2);
  }
  .pick button.on {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    outline: 1px solid color-mix(in srgb, var(--accent) 60%, transparent);
  }
  /* La miniatura de un esquema de colores (como en el formulario del host). */
  .swatch {
    display: inline-flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    width: 22px;
    height: 16px;
    padding: 0 3px;
    border-radius: 3px;
    border: 1px solid var(--line-strong);
    background: var(--s-bg, var(--term-bg));
    flex: none;
  }
  .swatch .f {
    display: block;
    height: 2px;
    width: 70%;
    background: var(--s-fg, var(--term-fg));
  }
  .swatch span {
    display: flex;
    gap: 2px;
  }
  .swatch span i {
    display: block;
    height: 2px;
    flex: 1;
  }
  .swatch .a {
    background: var(--s-a, var(--accent));
  }
  .swatch .b {
    background: var(--s-b, var(--text-3));
  }
  .tabmenu hr {
    border: 0;
    border-top: var(--border) solid var(--line);
    margin: 4px 2px;
  }
  .tab:hover {
    color: var(--text);
    background: var(--panel-2);
  }
  .tab.on {
    background: var(--panel-2);
    color: var(--text);
    border-color: var(--line-strong);
  }
  .tab.vault {
    padding-right: 14px;
    flex: none;
  }
  .tab.new {
    background: none;
    color: var(--text-3);
    padding: 0 10px;
    flex: none;
  }
  .tab.new:hover {
    color: var(--text);
    background: var(--hover);
  }
  .label {
    min-width: 0;
  }
  .dot {
    display: grid;
    color: var(--accent);
    flex: none;
  }
  /* Sobre una pestaña activa pintada con el acento, el icono va en el color de tinta. */
  :global([data-theme="athanor"]) .tab.on .dot,
  :global([data-theme="poolsuite"]) .tab.on .dot {
    color: var(--accent-ink);
  }
  .dot.dead {
    color: var(--text-3);
  }
  .x {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    border-radius: 4px;
    flex: none;
    opacity: 0.55;
  }
  .x:hover {
    opacity: 1;
    background: var(--hover);
  }
  /* Muchas pestañas: angostas, la X sale del flujo y aparece encima del borde derecho solo en
     la activa o bajo el mouse (si entrara y saliera del flujo, las pestañas saltarian al pasar
     el mouse), y el nombre se queda con el lugar. Todas del mismo ancho y no se achican mas:
     si no entran, la fila se desplaza de costado (antes se seguian achicando hasta quedar
     en el icono, y al arrastrar cambiaban de ancho y saltaban). La fila toma todo el lugar
     libre: medida por su contenido quedaba angosta y el resto se lo llevaba .drag. */
  .tabs.crowded {
    flex: 1 1 0;
  }
  /* Queda un margen para arrastrar la ventana (el resto de la fila tambien sirve). */
  .tabs.crowded ~ .drag {
    flex: 0 0 24px;
  }
  .tab.slim {
    flex: 0 0 120px;
  }
  .tab.slim {
    position: relative;
    gap: 6px;
    padding: 0 8px;
  }
  .tab.slim .x {
    position: absolute;
    right: 4px;
    top: 50%;
    translate: 0 -50%;
    background: inherit;
    box-shadow: -6px 0 6px -2px var(--panel-2);
    opacity: 0;
    pointer-events: none;
  }
  .tab.slim.on .x,
  .tab.slim:hover .x {
    opacity: 0.85;
    pointer-events: auto;
  }
  .tab.slim .x:hover {
    opacity: 1;
  }
  /* Colapsada: solo el icono (y el candado chico en la esquina si esta bloqueada). */
  .tab.collapsed {
    position: relative;
    flex: none;
    gap: 0;
    width: 36px;
    padding: 0;
    justify-content: center;
  }
  .lock {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    flex: none;
    color: var(--text-3);
  }
  .tab.collapsed .lock {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--panel-2);
    color: var(--text-2);
  }
  .drag {
    flex: 1;
    align-self: stretch;
  }
  .pending {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 700;
    color: #1a1a1a;
    background: var(--warn);
  }
  .update {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 11px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 650;
    color: var(--text);
    background: var(--panel-2);
    border: var(--border) solid var(--line-strong);
  }
  .update:hover {
    border-color: var(--accent);
  }
  .controls {
    display: flex;
    align-self: stretch;
  }
  .win {
    width: 46px;
    display: grid;
    place-items: center;
    color: var(--text-2);
    transition: background 0.12s, color 0.12s;
  }
  .win:hover {
    background: var(--hover);
    color: var(--text);
  }
  .win.close:hover {
    background: #c42b1c;
    color: #fff;
  }

  /* Poolsuite: barra de ventana del Mac clasico (rayas) y pestañas con borde negro. */
  :global([data-theme="poolsuite"]) .bar {
    background: var(--sidebar);
  }
  :global([data-theme="poolsuite"]) .drag {
    background: var(--titlebar);
    background-size: 100% 13px;
    background-repeat: no-repeat;
    background-position: center;
    margin: 0 8px;
  }
  :global([data-theme="poolsuite"]) .tab:not(.new) {
    border-color: var(--line);
  }
  :global([data-theme="poolsuite"]) .tab.on {
    background: var(--accent);
    color: var(--accent-ink);
    box-shadow: 2px 2px 0 var(--line);
  }
</style>
