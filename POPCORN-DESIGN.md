# PopCorn Design — plat, natirèl, modèn (v0.3.0)

Redesign chrome navigatè a (toolbar, ba onglè, ba adrès, meni, paj
paramèt / downloads / istwa). Rannman paj web yo pa chanje: Chromium
rann yo jan li te konn fè l.

## Prensip

- **Plat**: pa gen degradasyon, pa gen lonbraj lou. Yon sèl lonbraj
  lejè sou meni yo ak dyalòg yo sèlman.
- **Natirèl**: koulè cho, tèks ki li fasil, espas ki respire. Pa gen
  ble frèt "corporate" — aksan an se jòn zoranj PopCorn.
- **Modèn**: kwen awondi (pil pou ba adrès/rechèch, 8–12px pou kat),
  bouton won, eta klè (hover, aktif, enfim).

## Palèt

| Wòl | Limyè | Nwa |
| --- | --- | --- |
| Fon paj / fenèt | `#ffffff` / `zinc-100` | `zinc-950` |
| Sifas kat / panèl | `white` / `zinc-50` | `zinc-900` |
| Bòdi | `zinc-200` | `zinc-800` |
| Tèks prensipal | `zinc-900` | `zinc-100` |
| Tèks segondè | `zinc-500` | `zinc-400` |
| **Aksan PopCorn** | `#F59E0B` (amber-500) | `#F59E0B` |
| Aksan hover | `#D97706` (amber-600) | `#D97706` |
| Aksan dou (fon) | `amber-500/10` | `amber-500/10` |
| Prive | `#7C3AED` (violet-600) | `#7C3AED` |
| Danje | `red-600` | `red-400` |
| Siksè | `emerald-600` | `emerald-400` |

Aksan an te ble (`blue-600`) nan v0.2.1; li vin **amber** nan v0.3.0
— menm jòn ak logo PopCorn Engine lan, epi li rete lizib sou tou de
tèm yo. Mòd prive itilize **vyolèt** pou li pa janm konfonn ak yon
fenèt nòmal.

## Tipografi

- Fanmi: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
  (polis sistèm lan, pa gen polis web pou UI a).
- Tit paj: 18px semibold. Tit seksyon: 16px semibold. Tèks: 14px.
  Detay / endikasyon: 12px `zinc-500`.
- Kòd / URL: monospace sèlman kote li nesesè (modpas yo montre, chemen).

## Espas ak fòm

- Ba zouti: wotè 8 (32px) pou bouton yo, espas 4px ant yo.
- Ba adrès ak ba rechèch: fòm **pil** (`rounded-full`), fon
  `zinc-100` / `zinc-900`, bòdi `zinc-300` / `zinc-700`.
- Onglè: `rounded-t-lg`, wotè 36px, lajè 192px; onglè aktif la gen fon
  sifas la ak yon ti lonbraj; onglè k ap dòmi yo montre 💤.
- Kat (Settings, Extensions, Passwords): `rounded-xl`, bòdi, fon
  `zinc-50` / `zinc-900`; kat andedan yo `rounded-lg`.
- Bouton prensipal: pil, `amber-500`, tèks blan, `hover: amber-600`.
  Bouton segondè: pil oswa `rounded-md`, bòdi, fon transparan.
- Meni deroulan: `rounded-xl`, lonbraj `shadow-xl`, lajè 240–256px.

## Eta

- Hover: `zinc-200` / `zinc-800` sou bouton net yo.
- Enfim: `opacity-30`–`opacity-50`.
- Focus: `focus:border-amber-500` sou chan yo (pa gen outline ble).
- Prive: tout ba anwo yo vin vyolèt pal (`violet-50` /
  `violet-950`), ak yon badj 🕶 **Private** vyolèt fonse.

## Sa ki pa chanje

- Paj web yo (rannman Chromium), Reader view (eksepte koulè lyen yo,
  ki vin amber), panèl medya yo ak dyalòg download yo kenbe estrikti
  yo — sèlman aksan an chanje.
