# PopCorn Seed — sistèm dòmi / reveye a

> Yon grenn dòmi nan tè a, li pa mouri — li ap tann dlo a pou l pouse.
> Menm jan an, yon onglè PopCorn dòmi lè ou pa sèvi ak li, epi li reveye
> lè ou klike sou li.

## Konsèp lan

PopCorn Seed se siyati PopCorn Browser lan: resous yo dòmi tankou grenn
epi yo reveye lè ou bezwen yo. Se pa yon mòd ekonomi ki kache — se yon
sistèm vizib, ki eksplike tèt li, epi ki pa janm pèdi anyen.

## Mekanis lan (kijan li mache vre)

1. **Suspension** — yon onglè ou pa aktive depi yon tan konfigire
   (Settings → General → *Suspend inactive tabs*, pa defo 5 minit) gen
   webview li demonte. Sa vle di pwosesis rannman paj lan mouri, memwa
   li libere. Onglè a kenbe URL li, tit li, ak favicon li — anyen pa pèdi.
2. **Reveye** — klike sou onglè a epi li rechaje nan URL li te ye a.
   Yon ti endikatè 💤 sou onglè a montre li t ap dòmi.
3. **Endikatè Seed lan** — chip 🌱 nan dezyèm ranje toolbar lan montre,
   pou pwofil aktif lan:
   - konbyen onglè ap dòmi kounye a,
   - yon estimasyon memwa ekonomize (~60 MB pa onglè k ap dòmi, yon
     mwayèn pou yon paj nòmal — li make "est." paske paj yo varye),
   - memwa total navigatè a kounye a (soti nan pwosesis prensipal lan).
   Klike sou chip lan pou wè detay yo epi pou mete tout onglè yo dòmi
   kounye a (menm verifikasyon ak minitè otomatik lan, san tann).
4. **Minitè a** — tcheke chak 30 segond; yon onglè ki pa aktif depi plis
   pase delè a dòmi. Mete delè a sou 0 pou dezaktive suspension lan.

## Sa Seed pa fè

- Li pa fèmen onglè yo, li pa efase istwa oswa sesyon.
- Li pa "ekonomize" memwa nan yon sans mezi egzak pa paj: estimasyon
  an se yon mwayèn onèt (~60 MB pa onglè), pa yon mezi pa pwosesis.
- Li pa dòmi onglè aktif lan, ni onglè ki poko janm aktive.

## Kote kòd lan ye

- `src/renderer/App.jsx` — `runSuspensionCheck()` (minitè + bouton
  "dòmi kounye a"), eta `suspended` sou onglè yo.
- `src/renderer/components/SeedIndicator.jsx` — chip 🌱 + panèl detay.
- `src/renderer/components/WebviewTab.jsx` — demonte/remonte webview lan.
- `src/renderer/components/TabBar.jsx` — endikatè 💤 sou onglè k ap dòmi.
- `src/main/ipc.js` (`lb:app-memory`) + `src/main/main.js`
  (`getMemoryInfo()`) — memwa total pwosesis lan pou endikatè a.
- `src/main/store.js` — `suspendInactiveTabsMinutes` (pa defo 5).
