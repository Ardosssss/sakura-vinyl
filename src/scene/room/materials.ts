import * as THREE from 'three';
import { labelCanvas } from '../../covers/demo';
import { loadKtx } from '../plates';
import { DECK } from '../layout';
import { makeLit, type LitOptions } from './light';

type Shader = { vertexShader: string; fragmentShader: string };

/** Holz: Farbbild plus kombiniertes Bild mit Normale (RG) und Rauheit (B). */
const woodPatch = (s: Shader) => {
  s.fragmentShader = s.fragmentShader
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=roughness*(.45+1.1*texture2D(normalMap,vNormalMapUv).b);')
    .replace(
      '#include <normal_fragment_maps>',
      'vec3 mapN=vec3(texture2D(normalMap,vNormalMapUv).xy*2.-1.,1.); mapN.z=sqrt(max(0.,1.-dot(mapN.xy,mapN.xy))); mapN.xy*=normalScale; normal=normalize(tbn*mapN);',
    );
};

/** Gebürstetes Aluminium: feine Striche entlang X, verlaufen in der Ferne zu gleichmässiger Rauheit. */
const brushed = (s: Shader) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <roughnessmap_fragment>',
    `float svF=1.-smoothstep(.2,1.1,fwidth(vWp.z)*620.);
     float svB=mix(.5,vnoise(vec2(vWp.x*9.,vWp.z*620.)),svF)*.6+vnoise(vec2(vWp.x*3.,vWp.z*150.))*.4;
     float roughnessFactor=roughness*(.72+.56*svB); diffuseColor.rgb*=.93+.12*svB;`,
  );
};

/** Schallplatte: Rillen, Titelabstände, Etikett. Objektkoordinaten kommen aus der UV-Abwicklung. */
const vinylPatch = (s: Shader) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vDisc; varying float vTop;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDisc=(uv-.5)*.2; vTop=normal.y;');
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vDisc; varying float vTop; uniform sampler2D uLabel;')
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float svR0=length(vDisc); float svPx=fwidth(svR0);
      float svLab=1.-smoothstep(.0496-svPx,.0496+svPx,svR0);
      vec2 svLu=vDisc/.1+.5; if(vTop<0.) svLu.x=1.-svLu.x;
      vec3 svLc=texture2D(uLabel,svLu).rgb;
      // Rillen: Lautstärkemuster, Leerrillen zwischen den Titeln, glatter Rand und Auslauf
      float svTrk=0.; for(int i=0;i<4;i++){ float c=.0665+.0205*float(i)+.003*sin(float(i)*5.1); svTrk=max(svTrk,1.-smoothstep(.0003,.0003+max(svPx,.0004),abs(svR0-c))); }
      float svIn=smoothstep(.0575,.0605,svR0)*(1.-smoothstep(.1455,.1465,svR0));
      float svMod=mix(.5,vnoise(vec2(svR0*2600.,3.)),1.-smoothstep(.2,.9,svPx*2600.))*.5+vnoise(vec2(svR0*420.,atan(vDisc.y,vDisc.x)*1.4))*.5;
      vGroove=svIn*(1.-svTrk*.85)*(.78+.44*svMod)*(1.-svLab)+.04;
      diffuseColor.rgb=mix(vec3(.0085,.0085,.0092)*(1.+.5*svTrk),svLc,svLab);`,
    )
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(mix(.10,.24,svIn),.62,svLab);')
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      // minimaler Höhenschlag: macht die Drehung in den Spiegelungen sichtbar
      { float a=atan(vDisc.y,vDisc.x); normal=normalize(normal+(1.-svLab)*vec3(.0045*sin(a),.0035*sin(2.*a+1.),0.)); }`,
    );
};

let label: THREE.CanvasTexture | null = null;
export function vinyl(uCenter: THREE.IUniform): THREE.MeshStandardMaterial {
  if (!label) {
    label = new THREE.CanvasTexture(labelCanvas());
    label.colorSpace = THREE.SRGBColorSpace;
    label.anisotropy = 8;
  }
  return makeLit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0 }), {
    grooves: true,
    key: 'vinyl',
    uniforms: { uCenter, uGroove: { value: 1 }, uLabel: { value: label } },
    patch: vinylPatch,
  });
}

/** Washi-Papier der Lampe: Fasern, Helligkeit fällt vom Leuchtmittel nach aussen ab. */
export const washiGlow = { value: new THREE.Vector3() };
const washiPatch = (s: Shader) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPaper;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaper=uv;');
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vPaper; uniform vec3 uGlowC;')
    .replace(
      '#include <emissivemap_fragment>',
      `vec2 q=vPaper; float fib=vnoise(q*vec2(26.,70.))*.55+vnoise(q*vec2(120.,40.)+7.)*.45; float strand=smoothstep(.80,.97,vnoise(vec2(q.x*17.+q.y*11.,q.y*61.-q.x*23.)));
      float d=length((q-vec2(.5,.46))*vec2(.82,1.05)); float g=.30+1.0*exp(-d*d*4.2);
      totalEmissiveRadiance+=uGlowC*g*(.86+.26*fib+.16*strand); diffuseColor.rgb*=.88+.2*fib;`,
    );
};

/** Rinde und Moos: unregelmässige Flecken statt einer einheitlichen Farbe. */
const organic = (freq: [number, number, number], amount: number) => (s: Shader) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <color_fragment>',
    `#include <color_fragment>
    { vec3 q=vWp*vec3(${freq.map((f) => f.toFixed(1)).join()}); float n=vnoise(q.xy+q.z*.7)*.6+vnoise(q.zy*2.3+q.x)*.4; diffuseColor.rgb*=1.+${amount.toFixed(2)}*(n-.5)*2.; }`,
  );
};

/** Gravur der kleinen Messingplakette an der Zargenfront. */
export function badgeText(): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1c1006';
  g.font = '600 74px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.letterSpacing = '16px';
  g.fillText('SAKURA VINYL', 392, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.054, 0.009), makeLit(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.7 }), { key: 'badge' }));
  m.position.set(0, 0.062, DECK.depth / 2 + 0.0016);
  m.raycast = () => {};
  return m;
}

const simple = (color: number, roughness: number, metalness = 0, o: LitOptions = {}) => makeLit(new THREE.MeshStandardMaterial({ color, roughness, metalness }), { ao: true, key: 'plain', ...o });

export interface Woods {
  table: THREE.MeshStandardMaterial;
  walnut: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  stand: THREE.MeshStandardMaterial;
  frame: THREE.MeshStandardMaterial;
}

export async function loadWoods(anisotropy: number): Promise<Woods> {
  const pair = async (n: string, rx: number, ry: number, ox = 0, oy = 0) => {
    const [map, nr] = await Promise.all([loadKtx(`tex_${n}_color`, { srgb: true, repeat: true, anisotropy }), loadKtx(`tex_${n}_nr`, { repeat: true, anisotropy: Math.min(4, anisotropy) })]);
    for (const t of [map, nr]) {
      t.repeat.set(rx, ry);
      t.offset.set(ox, oy);
    }
    return { map, nr };
  };
  const [t, p, w] = await Promise.all([pair('table', 0.52, 0.52 * 1.6, 0.13, 0.31), pair('plinth', 1.7, 3.4, 0.2, 0.1), pair('wood', 1.1, 1.1)]);
  const wood = (x: { map: THREE.Texture; nr: THREE.Texture }, color: number, rough: number, bump: number, o: LitOptions) =>
    makeLit(new THREE.MeshStandardMaterial({ map: x.map, normalMap: x.nr, normalScale: new THREE.Vector2(bump, bump), color, roughness: rough }), { patch: woodPatch, key: 'wood', ...o });
  return {
    table: wood(t, 0xffffff, 0.62, 0.55, { table: true }),
    walnut: wood(p, 0xffffff, 0.5, 0.35, { ao: true }),
    dark: wood(w, 0xb9a294, 0.62, 0.5, { ao: true }),
    stand: wood(w, 0xffe2c4, 0.52, 0.5, { ao: true }),
    frame: wood(w, 0xd8c3b4, 0.66, 0.6, {}),
  };
}

/** Materialien der Blender-Modelle nach Namen. */
export function propMaterials(w: Woods): Record<string, THREE.Material> {
  const needles = simple(0x36541f, 0.62, 0, { ao: false });
  needles.side = THREE.DoubleSide;
  return {
    walnut: w.walnut,
    standWood: w.stand,
    darkWood: w.dark,
    tableWood: w.table,
    black: simple(0x0b0b0c, 0.5),
    rubber: simple(0x101011, 0.78),
    aluTop: simple(0x9d9993, 0.36, 1, { patch: brushed, key: 'brushed' }),
    aluPlatter: simple(0xcfccc6, 0.24, 1),
    alu: simple(0xd6d3cd, 0.24, 1),
    aluDark: simple(0x6b6864, 0.33, 1),
    chrome: simple(0xe4e4e4, 0.1, 1),
    strobe: simple(0x161616, 0.6),
    cart: simple(0x4a100d, 0.3),
    wireR: simple(0x8c1a14, 0.5),
    wireG: simple(0x1f5a30, 0.5),
    ivory: simple(0xd9cba9, 0.5),
    brass: simple(0xb88a45, 0.3, 1),
    ceramic: simple(0x7f8c82, 0.26),
    tea: simple(0x6f6a16, 0.06, 0, { ao: false }),
    glaze: simple(0x26404c, 0.3),
    moss: simple(0x3c4d15, 0.95, 0, { patch: organic([95, 260, 95], 0.42), key: 'moss' }),
    barkSmall: simple(0x5b4234, 0.9, 0, { patch: organic([170, 60, 170], 0.55), key: 'bark' }),
    needles,
    led: new THREE.MeshBasicMaterial({ color: 0x000000 }),
    washi: makeLit(new THREE.MeshStandardMaterial({ color: 0xe6d8bd, roughness: 0.85, side: THREE.DoubleSide }), { uniforms: { uGlowC: washiGlow }, patch: washiPatch, key: 'washi' }),
  };
}
