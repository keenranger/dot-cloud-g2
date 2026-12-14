// Both Workers serve standalone HTML here, without the app's stylesheet or client runtime.
export const connectionFrame = `<style>
:root {
  --primary: #0052ff;
  --pressed: #003ecc;
  --ink: #0a0b0d;
  --body: #5b616e;
  --canvas: #fff;
  --soft: #f7f7f7;
  --neutral: #eef0f3;
  --line: #dee1e6;
  --field: #7c828a;
}
* { box-sizing: border-box }
body {
  max-width: 42rem;
  margin: 0 auto;
  padding: clamp(1.5rem, 6vw, 4rem) 1rem;
  font: 1rem/1.5 -apple-system, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: var(--body);
  background: var(--soft);
  overflow-wrap: anywhere;
}
header { display: flex; align-items: center; gap: .5rem; margin-bottom: 1.5rem; font-size: 1.125rem }
header, label, strong { font-weight: 600; color: var(--ink) }
svg { width: 2.5rem; flex: none; fill: var(--primary) }
main { background: var(--canvas); border: 1px solid var(--line); border-radius: 24px; padding: clamp(1.25rem, 5vw, 2rem) }
h1 {
  margin: 0 0 1.5rem;
  font-size: clamp(2rem, 6vw, 2.75rem);
  font-weight: 400;
  line-height: 1.13;
  letter-spacing: -.02em;
  color: var(--ink);
  text-wrap: balance;
}
:lang(ko) { word-break: keep-all }
p { margin: 1rem 0 }
p:last-child { margin-bottom: 0 }
.details, code {
  display: block;
  background: var(--soft);
  padding: .875rem 1rem;
  border-radius: 12px;
}
code { margin: .75rem 0; font: 500 .9375rem/1.5 ui-monospace, monospace; color: var(--ink); user-select: all }
.note { font-size: .875rem }
a { color: var(--primary); text-underline-offset: .2em }
form { display: flex; flex-wrap: wrap; gap: .75rem }
form, .button { margin-top: 1.5rem }
label, input { width: 100% }
input {
  font: inherit;
  color: var(--ink);
  padding: .75rem 1rem;
  border: 1px solid var(--field);
  border-radius: 12px;
}
button, .button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  min-height: 44px;
  padding: .75rem 1.25rem;
  border: 1px solid transparent;
  border-radius: 100px;
  color: var(--canvas);
  background: var(--primary);
  font: inherit;
  font-weight: 600;
  line-height: 1.15;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
}
button:active, .button:active { background: var(--pressed) }
button[value="deny"] { color: var(--ink); background: var(--neutral) }
:focus-visible { outline: 3px solid var(--primary); outline-offset: 3px }
@media (max-width: 32rem) {
  button, .button { width: 100% }
}
</style>
<header><svg aria-hidden="true" viewBox="0 0 40 24"><path fill-rule="evenodd" d="M1 5a3 3 0 0 1 3-3h11a4 4 0 0 1 4 4v2h2V6a4 4 0 0 1 4-4h11a3 3 0 0 1 3 3v8a9 9 0 0 1-18 0v-1h-2v1a9 9 0 0 1-18 0zm4 1v7a5 5 0 0 0 10 0V6zm20 0v7a5 5 0 0 0 10 0V6z"/></svg>Dots Lens for G2</header>`;
