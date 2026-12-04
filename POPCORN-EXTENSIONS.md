# PopCorn Extensions — ekstansyon PopCorn sèlman (v0.3.0)

## Poukisa yon nouvo sistèm?

Nan v0.2.1, PopCorn Browser te chaje ekstansyon **Chrome** yo:
`electron-chrome-extensions` + `electron-chrome-web-store` + Chrome Web
Store. Sa te mare navigatè a ak Google (magazen, fòma manifest, yon
gwo API nou pa kontwole), epi li te fè PopCorn sanble ak yon kopi Chrome.

Nan v0.3.0, sistèm Chrome lan **retire nèt**:

- Depandans `electron-chrome-extensions` ak `electron-chrome-web-store`
  yo retire nan `package.json` — yo pa nan build lan ankò.
- Bouton "Chrome Web Store" lan retire; pa gen okenn wout pou ouvri
  Chrome Web Store lan ankò.
- `src/extensions/` (ansyen modil Chrome lan) pa chaje ankò e li pa nan
  lis fichye build lan. (Dosye a rete nan repo a kòm achiv; gade nòt nan
  `src/extensions/MODULE.md`.)
- Olye de sa, PopCorn gen pwòp sistèm li: yon ekstansyon se yon dosye
  ak yon manifest **`popcorn.json`** ak script JavaScript òdinè, ki pale
  ak yon ti API **`window.popcorn`**.

## Fòma yon ekstansyon PopCorn

```
my-extension/
  popcorn.json
  content.js
```

`popcorn.json`:

```json
{
  "id": "my-extension",
  "name": "My Extension",
  "version": "1.0.0",
  "description": "What it does.",
  "permissions": ["storage", "tabs"],
  "content_scripts": [
    { "matches": ["https://example.com/*"], "js": ["content.js"] }
  ]
}
```

- `id`: lèt miniskil, chif, `-` oswa `_` sèlman; li **dwe** matche ak
  non dosye a nan dosye jere a.
- `version`: fòma `1.0.0`.
- `permissions`: sèlman `storage` ak `tabs` egziste nan v0.3.0.
- `content_scripts[].matches`: glob URL — `*://*/*`,
  `https://example.com/*`, `https://*.example.com/*` (`*` matche
  nenpòt karaktè, `/` ak `.` ladan).
- `content_scripts[].js`: fichye relatif (pa gen `..`, pa gen chemen
  absoli). `run_at` ka `document_idle` (pa defo) oswa `document_start`.

## API `window.popcorn` (v0.3.0)

- `popcorn.runtime.id` — id ekstansyon k ap kouri a.
- `popcorn.storage.local.get(keys)` / `.set(items)` / `.remove(keys)` —
  Promise. Depo JSON pa ekstansyon, nan
  `<userData>/popcorn-extensions-data/<id>.json`. **Li pa chifre**:
  pa mete modpas oswa sekrè ladan (modpas yo ale nan vault chifre a).
- `popcorn.tabs.create({ url })` — ouvri yon URL nan yon nouvo onglè
  (nan menm fenèt lan).

Script kontni yo enjekte apre paj lan fin chaje (document_idle) epi yo
kouri nan mond prensipal paj lan, ak `window.popcorn` ki deja la (enjekte
pa preload lan kòm yon eleman `<script>` nan kòmansman dokiman an).

## Règ refi manifest.json lan

Loader lan (`src/popcorn-extensions/index.js`) **refize** nenpòt dosye
ki gen yon `manifest.json` Chrome — **menm si li gen yon popcorn.json
valid bò kote l**. Yon manifest Chrome bò kote yon manifest PopCorn se
anbigi: aksepte l an silans ta defèt tout objektif nouvo sistèm lan.
Dosye yo refize yo parèt nan Settings → Extensions, nan seksyon
"Refused folders", ak rezon an — itilizatè a wè sa ki te sote ak
poukisa, olye li mande tèt li poukisa ekstansyon an pa parèt.

Menm règ lan nan dyalòg "Load unpacked": chwazi yon dosye ki gen
`manifest.json` epi w ap resevwa yon mesaj ki eksplike refi a.

## Kote ekstansyon yo rete

- **Dosye jere**: `<userData>/popcorn-extensions/<id>/` — se la loader
  lan li yo. "Load unpacked" **kopye** dosye ou chwazi a la (li pa
  refere l sou plas), konsa "Remove" ka efase kopi a san li pa janm
  touche dosye sous ou a.
- **Eta aktive/dezaktive**: kle `popcornExtensionsState` nan store lan.
- **Depo API**: `<userData>/popcorn-extensions-data/<id>.json`.

## Jesyon

Settings → Extensions: lis, aktive/dezaktive, retire, chaje yon
ekstansyon (dyalòg dosye), ouvri dosye ekstansyon yo. Egzanp demo:
`demo-extensions/seed-chip/` — yon ti chip 🌱 sou chak paj, ki konte
vizit pa sit ak `popcorn.storage.local`.

## Limit (onèt)

- Pa gen paj background/service worker nan v0.3.0 — sèlman content
  scripts. Yon ekstansyon ki bezwen kouri an background toutan poko
  sipòte.
- Pa gen aksè nan UI navigatè a, ni nan istwa, signets, oswa vault lan.
- API a piti exprè: `storage` + `tabs` + `runtime` sèlman.
- Script kontni yo enjekte nan `did-finish-load` (document_idle):
  yon paj ki chaje trè ta ka resevwa script lan apre premye rannman an.
