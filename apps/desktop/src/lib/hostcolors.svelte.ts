// Los colores de la terminal de cada host (Hosts → editar → Terminal colors). Cada panel los
// pone como estilo en su elemento (ver `schemeStyle`): en un mosaico cada terminal tiene los
// de su host, y las que no tienen (locales, hosts sin esquema) heredan los de Settings.
//
// Una pestaña de grupo puede tener los suyos y su resaltado (clic derecho en la pestaña): valen
// para sus terminales mientras esten en el grupo, sin tocar el host. Afuera, cada una vuelve a
// lo suyo.
import { app, type TermTab } from "./state.svelte";
import { prefs } from "./prefs.svelte";
import { schemeStyle } from "./themes";

// El fondo translucido depende de la opacidad: con cada cambio de tema se vuelve a armar.
let rev = $state(0);
window.addEventListener("themechange", () => rev++);

/** La pestaña de grupo (lista a la izquierda) que tiene a este panel, si hay. */
export function groupOf(m: TermTab): TermTab | undefined {
  return app.terms.find((t) => t.members && !t.layout && t !== m && t.members.some((x) => x.key === m.key));
}

/** El esquema de un panel: el de su grupo si el grupo eligio uno, si no el propio del host;
 *  null si usa el general. */
export function tabScheme(m: TermTab): string | null {
  if (m.approvals || m.sftp) return null;
  const g = groupOf(m);
  if (g && g.scheme !== undefined) return g.scheme;
  if (m.local) return null;
  return app.snap?.hosts.find((h) => h.name === m.host)?.term_scheme ?? null;
}

/** El estilo con los colores de ese esquema ("" = hereda los generales). */
export function tabStyle(m: TermTab): string {
  void rev;
  return schemeStyle(tabScheme(m));
}

/** Si la terminal tiene el resaltado de sintaxis prendido: lo suyo, si no lo del grupo, si no
 *  Settings. */
export function highlightOf(m: TermTab): boolean {
  return m.highlight ?? groupOf(m)?.highlight ?? prefs.term.syntax;
}
