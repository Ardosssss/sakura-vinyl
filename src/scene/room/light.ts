/**
 * Licht im Raum. Die wichtigste Quelle ist das Fenster selbst: Jede Oberfläche bekommt
 * flächiges Licht aus der gerade sichtbaren Landschaft und spiegelt sie perspektivisch richtig.
 * Dazu kommen gerichtetes Licht (Sonne, Mond, heller Himmel) und die Tischlampe.
 */
import * as THREE from 'three';
import { TABLE, WINDOW_Z } from '../layout';
import { NOISE } from '../outside/shaders';

export const lit = {
  uLand: { value: null as THREE.Texture | null },
  /** Tangens-Bereich der Landschaftstextur. */
  uRegion: { value: new THREE.Vector4(-1, -0.26, 1, 0.46) },
  /** Fensteröffnung in der Ebene z = WINDOW_Z (x0, y0, x1, y1). */
  uWin: { value: new THREE.Vector4(-1.5, 0, 1.5, 1.35) },
  uWinGain: { value: 1 },
  uRoom: { value: new THREE.Vector3(0.08, 0.075, 0.07) },
  /** Weiche Verschattung der Tischplatte (links, Mitte, rechts, Umgebung). */
  uShade: { value: null as THREE.Texture | null },
  /** Lampe: Ort und Leuchtkraft, für Spiegelungen des Papierschirms. */
  uLampPos: { value: new THREE.Vector4(0.93, 0.17, -0.4, 0.075) },
  uLampColor: { value: new THREE.Vector3() },
  uTime: { value: 0 },
  /** Richtung zur Sonne (xyz) und Stärke der Lichtflecken unter den Zweigen (w). */
  uDapple: { value: new THREE.Vector4(0, 1, -1, 0) },
} satisfies Record<string, THREE.IUniform>;

/* Weiche Schatten brauchen mehr Stichproben als die fünf von three, sonst körnen sie sichtbar. */
{
  const chunk = THREE.ShaderChunk as Record<string, string>;
  const src = chunk.shadowmap_pars_fragment!;
  const from = src.indexOf('shadow = (');
  const to = src.indexOf(') * 0.2;', from);
  if (from > 0 && to > from)
    chunk.shadowmap_pars_fragment =
      src.slice(0, from) +
      'shadow=0.; int svN=shadowRadius>2.?14:6; for(int i=0;i<svN;i++) shadow+=textureLod(shadowMap,vec3(shadowCoord.xy+vogelDiskSample(i,svN,phi)*radius,shadowCoord.z),0.); shadow/=float(svN);' +
      src.slice(to + ') * 0.2;'.length);
}

const PARS_VERT = /* glsl */ `
varying vec3 vWp; varying vec3 vWn;
#ifdef SV_AO
attribute vec3 color; varying float vAo;
#endif
#ifdef SV_WINLIGHT
flat out vec3 vL0; flat out vec3 vL1; flat out vec3 vL2; flat out vec3 vH0; flat out vec3 vH1; flat out vec3 vH2;
uniform sampler2D uLand;
#endif
`;
const MAIN_VERT = /* glsl */ `
vWp=(modelMatrix*vec4(transformed,1.)).xyz; vWn=normalize(mat3(modelMatrix)*objectNormal);
#ifdef SV_AO
vAo=color.r;
#endif
#ifdef SV_WINLIGHT
float svL=log2(float(textureSize(uLand,0).x))-2.;
vL0=textureLod(uLand,vec2(.17,.24),svL).rgb; vL1=textureLod(uLand,vec2(.5,.24),svL).rgb; vL2=textureLod(uLand,vec2(.83,.24),svL).rgb;
vH0=textureLod(uLand,vec2(.17,.76),svL).rgb; vH1=textureLod(uLand,vec2(.5,.76),svL).rgb; vH2=textureLod(uLand,vec2(.83,.76),svL).rgb;
#endif
`;

const PARS_FRAG = /* glsl */ `
varying vec3 vWp; varying vec3 vWn;
uniform sampler2D uLand; uniform vec4 uRegion,uWin,uLampPos; uniform vec3 uRoom,uLampColor; uniform float uWinGain,uTime; uniform vec4 uDapple;
#ifdef SV_AO
varying float vAo;
#endif
#ifdef SV_WINLIGHT
flat in vec3 vL0; flat in vec3 vL1; flat in vec3 vL2; flat in vec3 vH0; flat in vec3 vH1; flat in vec3 vH2;
#endif
#ifdef SV_TABLE
uniform sampler2D uShade;
#endif
${NOISE}
const float SV_WZ=${WINDOW_Z.toFixed(3)};
/* Sonne fällt durch die Zweige vor dem Fenster: weiche, langsam wandernde Lichtflecken */
float svDapple(vec3 P){
  if(uDapple.w<.004) return 1.;
  vec2 q=P.xy-uDapple.xy/uDapple.z*(P.z-SV_WZ);
  vec2 s=vec2(sin(uTime*.41+q.y*1.7),sin(uTime*.33+q.x*1.3+2.))*.022;
  float n=vnoise((q+s)*vec2(3.4,3.9)+7.3)*.62+vnoise((q+s*1.8)*vec2(8.7,9.6)+41.)*.38;
  return mix(1.,.4+.95*smoothstep(.28,.64,n),uDapple.w);
}
/* Beleuchtungsstärke durch ein Sechstel der Fensterfläche */
float svPatch(vec3 P,vec3 N,vec2 c,vec2 s){
  vec3 d=vec3(c,SV_WZ)-P; float r2=dot(d,d); vec3 l=d/sqrt(r2);
  float a=s.x*s.y; return a*max(dot(N,l)*.92+.08,0.)*max(-l.z,0.)/(r2+a*.32);
}
vec3 svWindowIrradiance(vec3 P,vec3 N,vec4 shade){
  vec3 e=vec3(0.);
  #ifdef SV_WINLIGHT
  vec2 s=vec2((uWin.z-uWin.x)/3.,(uWin.w-uWin.y)/2.);
  float yl=uWin.y+s.y*.5, yh=yl+s.y, x0=uWin.x+s.x*.5;
  e+=(vL0*svPatch(P,N,vec2(x0,yl),s)+vH0*svPatch(P,N,vec2(x0,yh),s))*shade.r;
  e+=(vL1*svPatch(P,N,vec2(x0+s.x,yl),s)+vH1*svPatch(P,N,vec2(x0+s.x,yh),s))*shade.g;
  e+=(vL2*svPatch(P,N,vec2(x0+2.*s.x,yl),s)+vH2*svPatch(P,N,vec2(x0+2.*s.x,yh),s))*shade.b;
  #endif
  return e*uWinGain;
}
/* Spiegelung der Landschaft: Strahl trifft die Fensteröffnung; dahinter gilt nur die Richtung */
vec4 svWindowRadiance(vec3 P,vec3 R,float rough){
  if(R.z>-.015) return vec4(0.);
  float t=(SV_WZ-P.z)/R.z; if(t<0.) return vec4(0.);
  vec2 h=P.xy+R.xy*t; float k=.004+t*rough*rough*1.35;
  vec2 a=smoothstep(uWin.xy-k,uWin.xy+k,h)*(1.-smoothstep(uWin.zw-k,uWin.zw+k,h));
  float hit=a.x*a.y; if(hit<.002) return vec4(0.);
  vec2 uv=(R.xy/-R.z-uRegion.xy)/(uRegion.zw-uRegion.xy);
  float lod=log2(1.+rough*rough*float(textureSize(uLand,0).x)*.42);
  return vec4(textureLod(uLand,uv,lod).rgb*1.15,hit);
}
/* Der leuchtende Papierschirm als senkrechter Zylinder-Glanzpunkt */
vec3 svLampRadiance(vec3 P,vec3 R,float rough){
  vec3 d=uLampPos.xyz-P; float b=dot(d,R); if(b<0.) return vec3(0.);
  vec3 c=P+R*b-uLampPos.xyz; float w=uLampPos.w+b*rough*rough*1.1;
  vec2 q=vec2(length(c.xz),abs(c.y)-.075); float g=1.-smoothstep(uLampPos.w*.72,w*1.25+.004,q.x); g*=1.-smoothstep(uLampPos.w*.9,uLampPos.w+w,q.y+.02);
  return uLampColor*g*(uLampPos.w/w)*(uLampPos.w/w);
}
`;

/** Wird nach der Berechnung der Umgebungsanteile eingesetzt und ergänzt das Fensterlicht. */
const APPLY_FRAG = /* glsl */ `
#include <lights_fragment_maps>
{
  vec4 svS=vec4(1.); float svAo=1.; float svFill=1.;
  #ifdef SV_AO
  svAo=vAo;
  #endif
  #ifdef SV_TABLE
  svS=textureLod(uShade,vec2((vWp.x+${TABLE.halfWidth.toFixed(2)}*.5)/${TABLE.halfWidth.toFixed(2)},(vWp.z-(${TABLE.back.toFixed(2)}))/${(TABLE.front - TABLE.back).toFixed(2)}),.6);
  svAo=svS.a;
  #endif
  vec3 svN=transformDirectionByInverseViewMatrix(geometryNormal,viewMatrix);
  vec3 svV=normalize(cameraPosition-vWp);
  #ifdef SV_FILL
  svFill=SV_FILL;
  #endif
  iblIrradiance=iblIrradiance*uRoom*svAo*svFill+svWindowIrradiance(vWp,svN,svS)*mix(.35,1.,svAo);
  vec3 svR=reflect(-svV,svN);
  float svRough=material.roughness;
  svR=normalize(mix(svR,svN,svRough*svRough*.5));
  #ifdef SV_GROOVES
  // Konzentrische Rillen: Die Normale kippt radial, das Licht wird zum typischen Keil aufgefächert
  vec3 svRad=vWp-uCenter+vec3(1e-5);
  svRad=normalize(svRad-svN*dot(svRad,svN));
  vec3 svSum=vec3(0.); float svW=0.;
  for(int i=-4;i<=4;i++){
    float a=float(i)*.125; float w=exp(-a*a*7.5);
    vec3 n=normalize(svN+svRad*a*uGroove*vGroove); vec3 r=reflect(-svV,n);
    vec4 l=svWindowRadiance(vWp,r,.24);
    svSum+=(mix(radiance*uRoom,l.rgb,l.a)+svLampRadiance(vWp,r,.24))*w; svW+=w;
  }
  radiance=svSum/svW;
  #else
  vec4 svL=svWindowRadiance(vWp,svR,svRough);
  float svOcc=mix(1.,svAo,.55);
  #ifdef SV_TABLE
  svOcc=mix(.55+.45*dot(svS.rgb,vec3(.333)),1.,.35);
  #endif
  radiance=mix(radiance*uRoom*svAo,svL.rgb*svOcc,svL.a)+svLampRadiance(vWp,svR,svRough)*svOcc;
  #endif
  #ifdef USE_CLEARCOAT
  vec4 svC=svWindowRadiance(vWp,reflect(-svV,svN),material.clearcoatRoughness);
  clearcoatRadiance=mix(clearcoatRadiance*uRoom*svAo,svC.rgb,svC.a)+svLampRadiance(vWp,reflect(-svV,svN),material.clearcoatRoughness);
  #endif
}
`;

/** Das einzige gerichtete Licht ist Sonne oder Mond; nur dieses bekommt die Lichtflecken. */
const LIGHTS_BEGIN = (() => {
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const call = 'getDirectionalLightInfo( directionalLight, directLight );';
  if (!src.includes(call)) throw new Error('three: lights_fragment_begin hat sich geändert');
  return src.replace(call, `${call}\ndirectLight.color*=svDapple(vWp);`);
})();

export interface LitOptions {
  /** Umgebungsverdeckung aus dem Vertexattribut `color` (in Blender gebacken). */
  ao?: boolean;
  table?: boolean;
  /** Zusätzliches Raumlicht, z. B. damit Cover im Gegenlicht erkennbar bleiben. */
  fill?: number;
  /** Rillen der Schallplatte; benötigt `uCenter` und `uGroove`. */
  grooves?: boolean;
  uniforms?: Record<string, THREE.IUniform>;
  /** Zusätzliche Ersetzungen, z. B. Verformung oder Muster. */
  patch?: (s: { vertexShader: string; fragmentShader: string }) => void;
  key?: string;
}

/** Ergänzt ein Standardmaterial um Fensterlicht und Fensterspiegelung. */
export function makeLit<M extends THREE.MeshStandardMaterial>(m: M, o: LitOptions = {}): M {
  m.vertexColors = false;
  m.defines = { ...m.defines, SV_WINLIGHT: '', ...(o.ao ? { SV_AO: '' } : {}), ...(o.table ? { SV_TABLE: '' } : {}), ...(o.fill ? { SV_FILL: o.fill.toFixed(2) } : {}), ...(o.grooves ? { SV_GROOVES: '' } : {}) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, lit, o.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${PARS_VERT}`).replace('#include <project_vertex>', `#include <project_vertex>\n${MAIN_VERT}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS_FRAG}${o.grooves ? 'uniform vec3 uCenter; uniform float uGroove; float vGroove=1.;' : ''}`)
      .replace('#include <lights_fragment_begin>', LIGHTS_BEGIN)
      .replace('#include <lights_fragment_maps>', APPLY_FRAG);
    o.patch?.(s);
  };
  const key = `sv:${o.key ?? ''}:${Object.keys(m.defines).join()}`;
  m.customProgramCacheKey = () => key;
  return m;
}

/**
 * Spiegelumgebung des Innenraums: dunkle Holzdecke, helle Wand, Shoji seitlich.
 * Auf mittlere Helligkeit 1 ausgelegt; `uRoom` gibt Farbe und Stärke vor.
 */
export function roomEnvironment(gl: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c, c * 0.92, c * 0.84), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    s.add(m);
  };
  box(9, 0.1, 9, 0, 2.6, 3, 0.35);
  for (let i = -4; i <= 4; i++) box(9, 0.16, 0.14, 0, 2.5, 3 + i, 0.12);
  box(9, 0.1, 9, 0, -0.75, 3, 0.55);
  box(0.1, 3.4, 9, -4.4, 0.95, 3, 0.8);
  box(0.1, 3.4, 9, 4.4, 0.95, 3, 0.8);
  box(9, 3.4, 0.1, 0, 0.95, 7.4, 0.9);
  for (const x of [-4.3, 4.3]) {
    box(0.02, 1.9, 3.2, x, 0.85, 2.6, 4.2);
    for (let i = -3; i <= 3; i++) box(0.04, 1.9, 0.03, x * 0.995, 0.85, 2.6 + i * 0.5, 0.1);
    for (let i = -2; i <= 2; i++) box(0.04, 0.03, 3.2, x * 0.995, 0.85 + i * 0.42, 2.6, 0.1);
  }
  for (const x of [-2.2, 0, 2.2]) box(1.7, 1.9, 0.02, x, 0.95, 7.3, 2.6);
  const p = new THREE.PMREMGenerator(gl);
  const t = p.fromScene(s, 0.015, 0.05, 30).texture;
  p.dispose();
  s.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return t;
}
