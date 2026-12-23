import type { SkinId } from './skins';

// The first three stops shape the upper loop and stem, the last three the folded leg.
type Ribbon = [light: string, body: string, base: string, crease: string, fold: string, tip: string];
const ribbons: Record<SkinId, Ribbon> = {
  'aurora-light': ['#57caff','#4866ed','#393cbd','#302884','#7255eb','#b188ff'],
  'aurora-dark':  ['#89edff','#668aff','#5963ec','#423baf','#9676ff','#d6aeff'],
  glacier:        ['#57d6ff','#2676ee','#2945ba','#19368f','#5069f4','#95adff'],
  'deep-sea':     ['#92ffff','#14cde4','#2880e5','#2253af','#597cfa','#abaaff'],
  bubblegum:      ['#ff93ce','#ad49dc','#6b30bc','#562097','#a739c4','#fc70bc'],
  dusk:           ['#ffe1a2','#ff948d','#e25599','#ac377e','#eb62b2','#ffb6db'],
  'mint-coast':   ['#39dcae','#079786','#03605f','#02455b','#057ea3','#34c9dd'],
  obsidian:       ['#c1faff','#84c6ff','#7684fd','#6452b8','#b290ff','#f1b6ff'],
  paper:          ['#eea079','#c6613e','#934328','#7c341d','#b75839','#ed946d'],
  ink:            ['#d46953','#a7352e','#701e21','#4d1017','#912a24','#ca5948'],
  graphite:       ['#71717a','#29292e','#111114','#08080a','#393940','#74747e'],
  eye:            ['#5ca36f','#307847','#215139','#163c2e','#33714e','#629968'],
};

// Same geometry for the sidebar, skin previews, browser tab and install icons.
export function brandSvg(id: SkinId, maskable = false) {
  const [light, body, base, crease, fold, tip] = ribbons[id];
  const view = maskable ? '-12 -12 72 72' : '0 0 48 48';
  const backdrop = maskable ? '<rect x="-12" y="-12" width="72" height="72" fill="#f4f6ff"/>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" fill="none">${backdrop}
<defs>
<linearGradient id="a" x1="14" x2="29" y1="6" y2="43" gradientUnits="userSpaceOnUse">
<stop stop-color="${light}"/><stop offset=".59" stop-color="${body}"/><stop offset="1" stop-color="${base}"/>
</linearGradient>
<linearGradient id="b" x1="18" x2="43" y1="23" y2="41" gradientUnits="userSpaceOnUse">
<stop stop-color="${crease}"/><stop offset=".55" stop-color="${fold}"/><stop offset="1" stop-color="${tip}"/>
</linearGradient>
</defs>
<path fill="url(#a)" d="M4 44 12 12C13.4 6.7 16.5 4 22 4h9c11 0 15 9.7 9 18-2.7 3.7-7.6 6.1-13.2 6.1H16l2.2-8h9c3 0 5.4-1.5 5.9-4 .4-2.4-1-4-4.2-4h-7.6L15 37c-1.2 4.7-5.2 7-11 7Z"/>
<path d="M18.2 20.1h9.5c-2 0-2.5 1.3-1.2 3L43.7 44h-8.1c-3.3 0-5.6-1-7.5-3.6L16 28.1z" fill="url(#b)"/>
<path fill="#ffffff" opacity=".42" d="m12 12 9.3.1-8.6-2.3Z"/>
</svg>`;
}

const icons = new Map<SkinId, string>();
export function brandIcon(id: SkinId) {
  let icon = icons.get(id);
  if (!icon) {
    icon = 'data:image/svg+xml,' + encodeURIComponent(brandSvg(id));
    icons.set(id, icon);
  }
  return icon;
}
